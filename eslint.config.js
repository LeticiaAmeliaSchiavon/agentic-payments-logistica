import js from "@eslint/js";
import tseslint from "typescript-eslint";
export default tseslint.config(
  { ignores: ["**/node_modules/**", "**/dist/**", "**/cdk.out/**", "apps/web/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "no-restricted-syntax": [
        "error",
        { selector: "MemberExpression[object.name='process'][property.name='env'] > Identifier[name=/PRIVATE_KEY/]", message: "Chave privada nunca vem de variável de ambiente." }
      ]
    }
  }
,
  { files: ["**/test/**", "test-utils/**"], rules: { "@typescript-eslint/no-explicit-any": "off" } }
);
