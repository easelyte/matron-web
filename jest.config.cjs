module.exports = {
    testEnvironment: "jsdom",
    testEnvironmentOptions: { url: "http://localhost/" },
    testMatch: ["<rootDir>/test/unit-tests/journal/**/*-test.ts", "<rootDir>/src/journal/__tests__/**/*.test.{ts,tsx}"],
    transform: { "^.+\\.[jt]sx?$": "babel-jest", "^.+/scripts/.+\\.mjs$": "babel-jest" },
    transformIgnorePatterns: [],
    // Style sheets imported by a component are a build concern; tests get an empty module.
    moduleNameMapper: { "\\.(?:css|pcss)$": "<rootDir>/test/style-stub.cjs" },
    setupFiles: ["<rootDir>/test/setup.cjs"],
    modulePathIgnorePatterns: ["<rootDir>/.nx/"],
    collectCoverageFrom: ["<rootDir>/src/journal/**/*.{ts,tsx}", "!<rootDir>/src/journal/index.tsx"],
    coverageReporters: ["text-summary", "lcov"],
};
