module.exports = {
    "env": {
        "es6": true,
        "node": true
    },
    "parser": "@typescript-eslint/parser",
    "parserOptions": {
        "project": "tsconfig.json",
        "sourceType": "module"
    },
    "plugins": [
        "@typescript-eslint"
    ],
    "rules": {
        "@typescript-eslint/member-delimiter-style": "off",
        "@typescript-eslint/prefer-for-of": "error",
        "@typescript-eslint/semi": "off",
        "@typescript-eslint/type-annotation-spacing": "off",
        "@typescript-eslint/no-unused-vars": ["warn", { "argsIgnorePattern": "^_", "varsIgnorePattern": "^_" }],
        "arrow-parens": "off",
        "camelcase": "off",
        "curly": "off",
        "eqeqeq": [
            "error",
            "always"
        ],
        "id-match": "error",
        "no-debugger": "error",
        "no-multiple-empty-lines": "warn",
        "no-trailing-spaces": "off",
        "no-underscore-dangle": "warn",
        "no-var": "error",
        "prefer-const": "off",
        "prefer-template": "off",
        "quote-props": [
            "error",
            "as-needed"
        ],
        "spaced-comment": "warn"
    }
};
