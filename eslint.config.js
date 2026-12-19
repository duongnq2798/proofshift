import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/", "node_modules/", "coverage/", ".proofshift/"] },
  ...tseslint.configs.recommended,
);
