import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { workspaceAliases } from "../../vite.shared";
export default defineConfig({ plugins: [react()], resolve: { alias: workspaceAliases }, build: { target: "es2022", sourcemap: false, manifest: true, chunkSizeWarningLimit: 1200 } });
