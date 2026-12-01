const { isDeepStrictEqual } = require('node:util');

function dependencyLock(bytes) {
  const lock = JSON.parse(bytes);
  // npm repeats the application's release version in two places. All installed
  // package versions, dependency ranges, resolved URLs and integrity hashes matter.
  if (lock.packages?.['']) {
    delete lock.version;
    delete lock.packages[''].version;
  }
  return lock;
}

module.exports = (left, right) => isDeepStrictEqual(dependencyLock(left), dependencyLock(right));
