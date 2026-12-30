/** The selection window: drag a box, or right-click to call it off. */

type Box = { x: number; y: number; width: number; height: number };
const api = (window as unknown as { area: { done: (selection: Box | null) => void } }).area;
const box = document.getElementById('box') as HTMLDivElement;
const cross = document.getElementById('cross') as HTMLDivElement;
const [across, down] = cross.children as unknown as [HTMLElement, HTMLElement];
let start: { x: number; y: number } | null = null;

function boxTo(x: number, y: number): Box {
  const from = start ?? { x, y };
  return {
    x: Math.min(from.x, x),
    y: Math.min(from.y, y),
    width: Math.abs(x - from.x),
    height: Math.abs(y - from.y),
  };
}

window.addEventListener('contextmenu', (event) => event.preventDefault());
window.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) {
    api.done(null);
    return;
  }
  start = { x: event.clientX, y: event.clientY };
  cross.hidden = true;
  document.body.setPointerCapture(event.pointerId);
});
window.addEventListener('pointermove', (event) => {
  if (!start) {
    across.style.transform = `translateY(${event.clientY}px)`;
    down.style.transform = `translateX(${event.clientX}px)`;
    cross.hidden = false;
    return;
  }
  const { x, y, width, height } = boxTo(event.clientX, event.clientY);
  box.hidden = false;
  Object.assign(box.style, {
    left: `${x}px`,
    top: `${y}px`,
    width: `${width}px`,
    height: `${height}px`,
  });
});
window.addEventListener('pointerup', (event) => {
  if (!start || event.button !== 0) return;
  const selection = boxTo(event.clientX, event.clientY);
  start = null;
  api.done(selection);
});
