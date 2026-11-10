// Native overflow scrolling keeps touch momentum, pinch zoom and keyboard access.
const viewport = document.querySelector('.room-viewport');
const image = document.querySelector('.room-image');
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
image.addEventListener('load', centerStar);
recenter.addEventListener('click', centerStar);
centerStar();
