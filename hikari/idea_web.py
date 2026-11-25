"""Search public pages and keep the exact text that supports an idea citation."""
import http.client
import ipaddress
import os
import re
import socket
import time
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import quote, urljoin, urlsplit, urlunsplit

import httpx

from .core import digest


BRAVE_URL = 'https://api.search.brave.com/res/v1/web/search'
MAX_BODY = 768 * 1024
MISSING_KEY = '请在 Hikari 主机设置 BRAVE_SEARCH_API_KEY 后重启服务，再搜索网页'


def search_key():
    return os.getenv('BRAVE_SEARCH_API_KEY', '').strip()


def find_pages(query, key, timeout):
    try:
        with httpx.Client(timeout=timeout, trust_env=False) as client:
            response = client.get(BRAVE_URL, params={'q': query, 'count': 3, 'safesearch': 'moderate'},
                                  headers={'X-Subscription-Token': key, 'Accept': 'application/json'})
            response.raise_for_status()
            rows = response.json().get('web', {}).get('results', [])
    except (httpx.HTTPError, ValueError, AttributeError):
        raise ValueError('网页搜索请求失败，请检查 Brave Search 配置、额度和主机网络') from None
    if not isinstance(rows, list):
        raise ValueError('网页搜索返回了无法读取的结果，请重试')
    return [row['url'] for row in rows[:3] if isinstance(row, dict) and isinstance(row.get('url'), str)]


def public_url(url):
    if len(url) > 2048 or any(char.isspace() or ord(char) < 32 or char == '\\' for char in url):
        raise ValueError('网页地址无效')
    parts = urlsplit(url)
    if (parts.scheme != 'https' or not parts.hostname or parts.username is not None or
            parts.password is not None or parts.port not in (None, 443)):
        raise ValueError('只回读公网 HTTPS 网页')
    hostname = parts.hostname.encode('idna').decode('ascii').rstrip('.')
    if not re.fullmatch(r'[a-z0-9-]+(?:\.[a-z0-9-]+)+', hostname, re.I):
        raise ValueError('只回读公网 HTTPS 网页')
    return urlunsplit(('https', hostname, quote(parts.path or '/', safe="/%:@!$&'()*+,;=~"),
                       quote(parts.query, safe="/%?:@!$&'()*+,;=~"), ''))


def is_public(address):
    ip = ipaddress.ip_address(address)
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped:
            return is_public(ip.ipv4_mapped)
        if ip.sixtofour or ip.teredo or ip in ipaddress.ip_network('64:ff9b::/96'):
            return False
    return ip.is_global and not ip.is_multicast and not ip.is_reserved


def connect_public(hostname, timeout):
    addresses = socket.getaddrinfo(hostname, 443, type=socket.SOCK_STREAM)
    if not addresses or any(not is_public(row[4][0]) for row in addresses):
        raise ValueError('网页地址未解析到公网')
    # Pin the resolved address while HTTPSConnection keeps hostname-based TLS verification.
    address = min(addresses, key=lambda row: row[0] != socket.AF_INET)[4][0]
    connection = http.client.HTTPSConnection(hostname, timeout=timeout)
    connection._create_connection = lambda _, *args: socket.create_connection((address, 443), *args)
    return connection


class PageText(HTMLParser):
    ignored = {'script', 'style', 'noscript', 'template', 'svg', 'nav', 'footer', 'aside', 'form', 'iframe'}

    def __init__(self):
        super().__init__()
        self.hidden = []
        self.title = []
        self.body = []
        self.main = []
        self.in_title = False
        self.in_head = False
        self.main_depth = 0

    def handle_starttag(self, tag, attrs):
        if tag in self.ignored:
            self.hidden.append(tag)
        if not self.hidden:
            if tag in {'head', 'title'}:
                setattr(self, f'in_{tag}', True)
            if tag in {'main', 'article'}:
                self.main_depth += 1
            if tag in {'p', 'li', 'br', 'div', 'h1', 'h2', 'h3', 'section'}:
                self.handle_data(' ')

    def handle_endtag(self, tag):
        if self.hidden:
            if tag == self.hidden[-1]:
                self.hidden.pop()
            return
        if tag in {'head', 'title'}:
            setattr(self, f'in_{tag}', False)
        if tag in {'main', 'article'}:
            self.main_depth = max(0, self.main_depth - 1)

    def handle_data(self, data):
        if self.hidden:
            return
        if self.in_title:
            self.title.append(data)
        elif not self.in_head:
            self.body.append(data)
            if self.main_depth:
                self.main.append(data)


def read_page(url, deadline):
    for _ in range(4):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return None
        url = public_url(url)
        parts = urlsplit(url)
        connection = connect_public(parts.hostname, min(remaining, 5))
        try:
            path = parts.path + ('?' + parts.query if parts.query else '')
            connection.request('GET', path, headers={'User-Agent': 'Hikari/1.0', 'Accept-Encoding': 'identity',
                                                     'Accept': 'text/html, text/plain'})
            with connection.getresponse() as response:
                if response.status in {301, 302, 303, 307, 308} and response.getheader('Location'):
                    url = urljoin(url, response.getheader('Location'))
                    continue
                mime = response.headers.get_content_type()
                if response.status != 200 or mime not in {'text/html', 'text/plain', 'application/xhtml+xml'}:
                    return None
                if response.getheader('Content-Encoding', 'identity').lower() != 'identity':
                    return None
                content = bytearray()
                while len(content) < MAX_BODY and time.monotonic() < deadline:
                    chunk = response.read1(min(16384, MAX_BODY - len(content)))
                    if not chunk:
                        break
                    content.extend(chunk)
                charset = response.headers.get_content_charset()
        finally:
            connection.close()
        if time.monotonic() >= deadline:
            return None
        if not charset and mime != 'text/plain':
            match = re.search(rb'<meta\b[^>]*charset\s*=\s*[\'\"]?([\w-]+)', content[:8192], re.I)
            charset = match[1].decode('ascii') if match else None
        text = content.decode(charset or 'utf-8', errors='replace')
        title = parts.hostname
        if mime != 'text/plain':
            parser = PageText()
            parser.feed(text)
            parser.close()
            title = ' '.join(''.join(parser.title).split())[:180] or title
            text = ''.join(parser.main or parser.body)
        excerpt = ' '.join(text.split())[:2400]
        if len(excerpt) < 80:
            return None
        return dict(url=url, title=title, label=parts.hostname, text=excerpt,
                    version=digest(excerpt.encode('utf-8')), read_at=datetime.now(timezone.utc).isoformat())
    return None


def search_and_read(queries, key, deadline, state, stopped):
    if not key:
        raise ValueError(MISSING_KEY)
    sources, attempted, read_urls = [], set(), set()
    for query in dict.fromkeys(queries):
        if stopped():
            raise InterruptedError()
        if len(sources) >= 4 or len(attempted) >= 8 or time.monotonic() >= deadline:
            break
        state('searching')
        try:
            links = find_pages(query, key, min(7, max(0.1, deadline - time.monotonic())))
        except ValueError:
            if sources:
                break
            raise
        for link in links:
            if stopped():
                raise InterruptedError()
            if len(sources) >= 4 or len(attempted) >= 8 or time.monotonic() >= deadline:
                break
            try:
                url = public_url(link)
                if url in attempted or url in read_urls:
                    continue
                attempted.add(url)
                state('reading')
                source = read_page(url, min(deadline, time.monotonic() + 7))
            except (ValueError, OSError, http.client.HTTPException, LookupError):
                continue
            if source and source['url'] not in read_urls:
                sources.append(source)
                read_urls.add(source['url'])
    return sources
