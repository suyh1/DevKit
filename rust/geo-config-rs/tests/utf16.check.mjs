import assert from 'node:assert/strict';
import { test } from 'node:test';
import { geoSignature, validateGeoOptions } from '../../../src/geo-config.ts';
import port from '../index.cjs';

test('UTF-16 signatures preserve the original JSON string in all three modes', () => {
  for (const text of ['\ud800', '\udfff', '\ud83d\ude00', 'e\ud800\n"\\中\udfff🙂\u0000']) {
    for (const options of [
      { mode: 'extract', dedupe: 'on' },
      { mode: 'convert', lon: text, lat: '' },
      { mode: 'circle', centerLat: text, radius: text },
    ]) {
      assert.equal(port.geoSignature(text, options), geoSignature(text, options));
    }
  }
});

test('free-text fields count UTF-16 units and preserve unpaired surrogates', () => {
  for (const field of ['lon', 'lat', 'centerLon', 'centerLat', 'radius']) {
    for (const text of ['a\ud800', '\udfff'.repeat(200), '🙂'.repeat(100)]) {
      const options = { [field]: text, extra: '\udfff' };
      assert.deepEqual(port.validateGeoOptions(options), validateGeoOptions(options));
    }
    const invalid = { [field]: '\ud800'.repeat(201) };
    const expected = { name: 'Error', message: '坐标或半径输入过长。' };
    assert.throws(() => validateGeoOptions(invalid), expected);
    assert.throws(() => port.validateGeoOptions(invalid), expected);
  }
});

test('surrogates in enumerated choices or precision retain the validation error', () => {
  for (const [options, message] of [
    [{ mode: '\ud800' }, '经纬度选项 mode 无效。'],
    [{ seconds: '\udfff' }, '精度 seconds 超出范围。'],
  ]) {
    for (const validate of [validateGeoOptions, port.validateGeoOptions]) {
      assert.throws(() => validate(options), { name: 'Error', message });
    }
  }
});

test('extension keys retain UTF-16 identity, own-property order and spread semantics', () => {
  const symbol = Symbol('extension');
  const reference = { label: 'opaque extension' };
  function sample(mode, reads) {
    const options = Object.create({ inherited: 'skip' });
    Object.defineProperty(options, 'nonEnumerable', { value: 'skip' });
    Object.defineProperty(options, '__proto__', { enumerable: true, value: 'own data property' });
    options['9'] = 'nine';
    options['2'] = 'two';
    options['\ufffd'] = 'replacement character';
    options['\ud800'] = 'high';
    options['\udfff'] = 'low';
    options['mode\0'] = 'a distinct extension';
    options['a\ud800b'] = reference;
    Object.defineProperty(options, 'next', { enumerable: true, get() {
      reads.push('next');
      delete options.toDelete;
      return '\ud800';
    } });
    options.toDelete = 'skip after getter';
    options[symbol] = reference;
    options.mode = mode;
    options.lon = '90';
    return options;
  }
  for (const mode of ['convert', 'circle', 'extract']) {
    const nativeReads = [], originalReads = [];
    const value = port.validateGeoOptions(sample(mode, nativeReads));
    const expected = validateGeoOptions(sample(mode, originalReads));
    assert.deepEqual(Reflect.ownKeys(value), Reflect.ownKeys(expected));
    assert.deepEqual(Object.getOwnPropertyDescriptors(value), Object.getOwnPropertyDescriptors(expected));
    assert.equal(value['a\ud800b'], reference);
    assert.equal(value[symbol], reference);
    assert.equal(Object.getPrototypeOf(value), Object.prototype);
    assert.equal(port.geoSignature('原文', sample(mode, nativeReads)), geoSignature('原文', sample(mode, originalReads)));
    assert.deepEqual(nativeReads, originalReads);
  }
});
