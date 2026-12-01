// Enforces Conventional Commits, which semantic-release uses to pick the next version.
/** @type {import('@commitlint/types').UserConfig} */
export default {
  extends: ['@commitlint/config-conventional'],
  // Dependabot subjects are conventional (see .github/dependabot.yml), but its bodies embed
  // release notes with long lines and URLs.
  ignores: [(message) => message.includes('Signed-off-by: dependabot[bot]')],
};
