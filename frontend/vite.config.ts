import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/v3/api-docs": process.env.API_TARGET ?? "http://127.0.0.1:8090",
      "/api": process.env.API_TARGET ?? "http://127.0.0.1:8090",
    },
  },
});
