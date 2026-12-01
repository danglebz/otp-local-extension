// Enforces Conventional Commits, which semantic-release uses to pick the next version.
/** @type {import('@commitlint/types').UserConfig} */
export default {
  extends: ['@commitlint/config-conventional'],
};
