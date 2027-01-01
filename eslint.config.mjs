import js from "@eslint/js";
import ts from "typescript-eslint";
export default [
  { ignores: ["out/**", ".tools/**", "release/**", "android/**", "dist/**"] },
  js.configs.recommended,
  ...ts.configs.recommended,
];
