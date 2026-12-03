import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { defineConfig } from "vitest/config";

const rootDir = dirname(fileURLToPath(import.meta.url));

const workspaceAliases = {
  "@story-engine/shared": resolve(rootDir, "packages/shared/src/index.ts"),
  "@story-engine/contracts": resolve(rootDir, "packages/contracts/src/index.ts"),
  "@story-engine/domain": resolve(rootDir, "packages/domain/src/index.ts"),
  "@story-engine/database": resolve(rootDir, "packages/database/src/index.ts"),
  "@story-engine/ai": resolve(rootDir, "packages/ai/src/index.ts"),
};

export default defineConfig({
  resolve: {
    alias: workspaceAliases,
  },
  test: {
    projects: [
      {
        resolve: { alias: workspaceAliases },
        test: {
          name: "unit",
          environment: "node",
          include: [
            "packages/*/tests/**/*.test.ts",
            "packages/*/src/**/*.test.ts",
            "apps/*/tests/**/*.unit.test.ts",
          ],
          exclude: [
            "**/node_modules/**",
            "**/dist/**",
            "**/*.integration.test.ts",
            "**/*.api.test.ts",
            "**/*.e2e.test.ts",
          ],
        },
      },
      {
        resolve: { alias: workspaceAliases },
        test: {
          name: "integration",
          environment: "node",
          fileParallelism: false,
          maxWorkers: 1,
          minWorkers: 1,
          testTimeout: 30000,
          include: [
            "packages/*/tests/**/*.integration.test.ts",
            "apps/*/tests/**/*.integration.test.ts",
            "apps/*/tests/**/*.api.test.ts",
            "apps/*/tests/**/*.workflow.test.ts",
          ],
          exclude: ["**/node_modules/**", "**/dist/**"],
        },
      },
    ],
  },
});
