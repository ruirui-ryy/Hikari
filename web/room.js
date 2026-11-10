// Native overflow scrolling keeps touch momentum, pinch zoom and keyboard access.
const viewport = document.querySelector('.room-viewport');
const image = document.querySelector('.room-image');
const playback = document.querySelector('#playback');
const playbackStatus = document.querySelector('#playback-status');
const recenter = document.querySelector('#recenter');
// Star chart centre measured from the supplied 1254×1254 artwork.
const starX = 622 / 1254;
let lastWidth = 0;
let lastHeight = 0;

function centerStar() {
  viewport.scrollLeft = Math.max(0, Math.min(
    image.clientWidth - viewport.clientWidth,
    image.clientWidth * starX - viewport.clientWidth / 2,
  ));
}

// Reframe only when layout dimensions change, never during a user's swipe.
const observer = new ResizeObserver(() => {
  const width = viewport.clientWidth;
  const height = image.clientHeight;
  if (width === lastWidth && height === lastHeight) return;
  lastWidth = width;
  lastHeight = height;
  centerStar();
});
observer.observe(viewport);
observer.observe(image);
image.addEventListener('loadedmetadata', centerStar);
recenter.addEventListener('click', centerStar);
centerStar();

// Keep controls outside the scene so touch gestures remain native scrolling.
image.muted = true;
function syncPlayback() {
  playback.textContent = image.paused ? '播放动画' : '暂停动画';
  playbackStatus.textContent = image.paused ? '动画已暂停 · 静音' : '静音循环播放';
}
async function playAnimation() {
  try {
    await image.play();
  } catch {
    playbackStatus.textContent = '自动播放未开始，点击「播放动画」重试。';
    playback.textContent = '播放动画';
  }
}
image.addEventListener('play', syncPlayback);
image.addEventListener('pause', syncPlayback);
image.addEventListener('error', () => {
  playbackStatus.textContent = '动画加载失败，请刷新页面重试。';
  playback.textContent = '播放动画';
});
playback.addEventListener('click', () => {
  if (image.paused) void playAnimation();
  else image.pause();
});
void playAnimation();
