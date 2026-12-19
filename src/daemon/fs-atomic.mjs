import atomic from '../utils/fs-atomic.cjs';

export const {
  execGit,
  serializeJsonForEval,
  formatJsonArgForEval,
  sanitizeGitRemoteUrl,
  assertNotSymlinkSync,
  writeFileAtomicSync,
  assertNotSymlinkAsync,
  writeFileAtomicAsync,
  isSafeRelativeSyncPath,
  isPathWithinRoot,
  hasSymlinkSegment,
  canonicalRealpathSync,
} = atomic;
