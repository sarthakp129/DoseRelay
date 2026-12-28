import ts from "typescript-eslint";
export default [
  { ignores: ["src/generated/**", "dist/**", "coverage/**"] },
  ...ts.configs.recommended,
];
