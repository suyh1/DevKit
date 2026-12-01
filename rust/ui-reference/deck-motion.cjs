const assert = require('node:assert/strict');
const sampleGestures = require('./deck-gestures.cjs');

// Runs in the application renderer. Sample the transition created by the real controls.
async function sampleDeck(reduced) {
  const deck = document.querySelector('.overview-deck');
  const overview = deck.closest('.home-overview');
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const results = [];
  for (const screen of ['library', 'launch']) {
    const selector = screen === 'library' ? '.overview-library-entry' : '.overview-back';
    const button = deck.querySelector(selector);
    if (!button || button.closest('[inert]')) throw Error('Inactive navigation control ' + selector);
    button.click();
    await nextFrame();
    if (overview.dataset.screen !== screen) throw Error('Navigation failed: ' + screen);

    const y = () => {
      const transform = getComputedStyle(deck).transform;
      return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
    };
    const transition = deck.getAnimations().find(a => a.transitionProperty === 'transform');
    const focus = document.activeElement;
    const result = { screen, focus: focus.id || focus.className,
      launchInert: deck.querySelector('.home-launch').inert,
      catalogInert: deck.querySelector('.home-catalog').inert,
      height: deck.getBoundingClientRect().height, samples: [] };
    if (reduced) {
      if (transition) throw Error('Reduced motion still animates the deck');
      result.samples.push({ ms: 0, y: y() });
    } else {
      if (!transition) throw Error('Missing deck transition: ' + screen);
      transition.pause();
      await transition.ready;
      const duration = transition.effect.getComputedTiming().duration;
      if (!(duration > 0)) throw Error('Invalid transition duration');
      result.duration = duration;
      result.keyframes = transition.effect.getKeyframes().map(({ offset, easing, transform }) => ({ offset, easing, transform }));
      for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
        transition.currentTime = duration * progress;
        result.samples.push({ ms: transition.currentTime, y: y() });
      }
      if (result.samples[0].y === result.samples[2].y || result.samples[2].y === result.samples[4].y) {
        throw Error('No intermediate movement: ' + screen);
      }
      transition.finish();
      await transition.finished;
    }
    await nextFrame();
    const target = screen === 'library' ? -result.height : 0;
    if (Math.abs(y() - target) > 0.01) throw Error('Deck did not settle at ' + target);
    results.push(result);
  }
  return results;
}

module.exports = async function measureDeck(web) {
  const traces = {};
  const cdp = web.debugger;
  cdp.attach('1.3');
  try {
    for (const preference of ['no-preference', 'reduce']) {
      await cdp.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: preference }] });
      traces[preference] = await web.executeJavaScript('(' + sampleDeck.toString() + ')(' + (preference === 'reduce') + ')');
      const gestures = await web.executeJavaScript('(' + sampleGestures.toString() + ')()');
      traces[preference + '-gestures'] = gestures;
    }
  } finally {
    cdp.detach();
  }
  return traces;
};

module.exports.compare = (baseline, candidate) => assert.deepStrictEqual(candidate, baseline);
