// Executed inside both the pinned original renderer and the candidate renderer.
module.exports = async function sampleGestures() {
  const home = document.querySelector('.home-overview');
  const launch = home.querySelector('.home-launch');
  const catalog = home.querySelector('.home-catalog');
  const editor = launch.querySelector('textarea');
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const trace = [];

  async function observe(label, expectedScreen, event, prevented = false) {
    await frame();
    for (let i = 0; i < 12 && home.dataset.screen !== expectedScreen; i++) await frame();
    const screen = home.dataset.screen;
    const focus = document.activeElement;
    if (screen !== expectedScreen || event.defaultPrevented !== prevented) {
      throw Error(label + ': expected screen=' + expectedScreen + ', prevented=' + prevented
        + ', got screen=' + screen + ', prevented=' + event.defaultPrevented);
    }
    trace.push({ label, screen, prevented: event.defaultPrevented, focus: focus.id || focus.className,
      launchInert: launch.inert, libraryInert: catalog.inert });
  }

  function wheel(target, deltaY, extra = {}) {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, ...extra });
    target.dispatchEvent(event);
    return event;
  }
  function touch(type, target, x, y, count = 1) {
    const points = Array.from({ length: count }, (_, identifier) =>
      new Touch({ identifier, target, clientX: x + identifier, clientY: y }));
    const event = new TouchEvent(type, { bubbles: true, cancelable: true,
      changedTouches: points, touches: type === 'touchstart' ? points : [] });
    target.dispatchEvent(event);
    return event;
  }

  // Set a deterministic clock only for the overview's gesture thresholds.
  const clock = Object.getOwnPropertyDescriptor(performance, 'now');
  // Each preference is sampled in this page; keep time monotonic across both recordings.
  let now = Math.ceil(performance.now()) + (matchMedia('(prefers-reduced-motion: reduce)').matches ? 20000 : 10000);
  Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
  try {
    launch.scrollTop = launch.scrollHeight;
    await observe('horizontal wheel', 'launch', wheel(launch, 32, { deltaX: 32 }));
    await observe('modified wheel', 'launch', wheel(launch, 32, { ctrlKey: true }));
    await observe('29 pixels', 'launch', wheel(launch, 29), true);
    now += 160;
    await observe('30 pixels in one gesture', 'library', wheel(launch, 1), true);
    now += 419;
    await observe('cooldown', 'library', wheel(catalog, -30), true);
    now += 1;
    await observe('consumed wheel tail', 'library', wheel(catalog, -30), true);
    now += 161;
    catalog.scrollTop = 32;
    if (catalog.scrollTop < 2) throw Error('Tool library fixture must scroll');
    await observe('scroll inside pane', 'library', wheel(catalog, -2, { deltaMode: 1 }));
    catalog.scrollTop = 0;
    await observe('same gesture reaches edge', 'library', wheel(catalog, -2, { deltaMode: 1 }));
    now += 161;
    await observe('new line wheel at edge', 'launch', wheel(catalog, -2, { deltaMode: 1 }), true);
    now += 420;
    touch('touchstart', editor, 20, 100);
    await observe('editor swipe', 'launch', touch('touchend', editor, 20, 45));
    touch('touchstart', launch, 20, 100, 2);
    await observe('multitouch', 'launch', touch('touchend', launch, 20, 45));
    touch('touchstart', launch, 20, 100);
    await observe('54 pixel swipe', 'launch', touch('touchend', launch, 20, 46));
    touch('touchstart', launch, 20, 100);
    await observe('diagonal swipe', 'launch', touch('touchend', launch, 75, 45));
    touch('touchstart', launch, 20, 100);
    touch('touchcancel', launch, 20, 100);
    await observe('cancelled swipe', 'launch', touch('touchend', launch, 20, 45));
    touch('touchstart', launch, 20, 100);
    await observe('55 pixel swipe', 'library', touch('touchend', launch, 20, 45));
    catalog.scrollTop = 0;
    now += 419;
    touch('touchstart', catalog, 20, 45);
    await observe('swipe cooldown', 'library', touch('touchend', catalog, 20, 100));
    now += 1;
    touch('touchstart', catalog, 20, 45);
    await observe('reverse swipe', 'launch', touch('touchend', catalog, 20, 100));
    now += 420;
    await observe('page wheel', 'library', wheel(launch, 1, { deltaMode: 2 }), true);
    catalog.querySelector('.overview-back').click();
    await frame();
  } finally {
    if (clock) Object.defineProperty(performance, 'now', clock);
    else delete performance.now;
  }
  return trace;
};
