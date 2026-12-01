import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";

// 站点地址与部署路径写在 site.config.json 里，改那个文件即可换部署位置。
// 那个文件是唯一来源 —— CI 不用再传环境变量，避免两处配置打架。
const siteConfig = JSON.parse(
  readFileSync(new URL("./site.config.json", import.meta.url), "utf8"),
);

export default defineConfig({
  site: siteConfig.site,
  base: siteConfig.base,
  trailingSlash: "ignore",
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    // MapLibre 的 worker 通过 import.meta.url 定位，
    // 预构建会重写该路径导致 dev 下 worker 加载失败。
    optimizeDeps: {
      // maplibre-gl 的 worker 用 import.meta.url 定位，预构建会重写路径；
      // @tools/shared 是工作区里的 TS 源码，预构建也不处理
      exclude: ["maplibre-gl", "@tools/shared"],
    },
    worker: {
      format: "es",
    },
  },
});
