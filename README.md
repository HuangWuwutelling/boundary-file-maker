# 地块边界文件制作

污染地块（土壤污染状况调查）边界文件生成工具。按《边界文件要求说明》V3.0
（环办土壤函〔2020〕176 号 附件 3）实现。

**纯静态、纯本地浏览器处理** —— 坐标数据不上传任何服务器（唯一联网项是
生成边界图片时拉取卫星影像瓦片）。

## 出处与许可

本项目基于 **[`liuxspro/tools`](https://github.com/liuxspro/tools)** 修改而来，
原作者为 liuxspro，原项目以 ISC 许可发布。核心库沿用
[`@liuxspro/create-boundary`](https://jsr.io/@liuxspro/create-boundary)（JSR，ISC）。

原作者的版权声明与许可条款完整保留在 [`LICENSE`](./LICENSE)，本仓库的修改部分
同样以 ISC 许可发布。在此致谢。

本仓库的改动见下文「与上游的差异」。

## 功能

- 输入 CSV / KML / KMZ 坐标，输出 **CGCS2000 Shapefile ZIP**
  - ZIP 内套同名文件夹（`<阶段><地块编码>/`），五件套 shp / shx / dbf / prj / cpg
  - DBF 字段名用字段代码（DKMC / DKDM / XZQDM / XZQMC / YDMJ / DH / SCRQ / SCDW / BZ）
- 同时输出 **边界图片 JPG**：卫星影像底图 + 红色边界 + 标注 / 指北针 / 比例尺
- 9 个调查阶段：初步调查、详细调查、风险评估、风险管控、修复、风险管控与修复、风险管控效果评估、修复效果评估、风险管控与修复效果评估
- 地图预览标出**地块中心点**（保证落在地块范围内；面积质心对凹形地块会落到地块外）
- 同一个地块有**互不相连**的多块区域时，CSV 里用**空行**分隔；
  最终 shp 里仍是同一条记录的多个 part（DBF 一行）
- 坐标**缺带号**（X 只有 6 位）时，列出全部 21 个候选带号及各自的**推算经纬度**，
  供对照地名选定 —— 带号在数学上无法从数据反推，每差一档就是 3° 经度

## 开发

```bash
pnpm install
pnpm dev          # http://localhost:4321/create-boundary/
pnpm build        # 静态产物在 apps/web/dist
pnpm check        # astro check
pnpm web:test     # 网页端单元测试
pnpm shared:test  # 共享包单元测试
pnpm cli:build    # 打包 CLI
pnpm cli:test     # CLI 端到端测试
```

> **Node 版本**：Astro 7 要求 `>= 22.23.4`。

## 部署

产物是纯静态文件，`pnpm build` 出来的 `apps/web/dist` 丢到任意静态托管即可。

**部署地址与路径统一在 `apps/web/site.config.json` 里配置**：

```json
{
  "name": "地块边界文件制作",
  "site": "https://你的域名.cn",
  "base": "/",
  "repo": "https://github.com/你的用户名/你的仓库"
}
```

- `base`：部署在子路径时填 `/子路径/`；用自定义域名或部署在根路径时留 `/`
- GitHub Pages 项目页（`<用户名>.github.io/<仓库名>/`）要把 `base` 设成 `/<仓库名>/`

### GitHub Pages

仓库里已经带了 `.github/workflows/deploy.yml`：推 `main` → 自动构建 → 部署。
在仓库 **Settings → Pages → Source** 选 **GitHub Actions** 即可。

### 其他方式

- **Vercel / Cloudflare Pages / Netlify**：直接连这个仓库就行（纯静态，零配置）
- **本地 / 内网**：`pnpm build` 后把 `apps/web/dist` 拷到任意 web 服务器，
  或直接双击 `dist/index.html` 打开

## 仓库结构

```
apps/web        网页端（Astro + React），静态输出
apps/cli        命令行端（Node），与网页端输出完全一致
packages/shared 两端共用的纯逻辑：调查阶段、CSV 分块、影像瓦片换算与渲染
```

## 与上游的差异

| # | 项 | 上游 | 本仓库 |
|---|---|---|---|
| 1 | 调查阶段 | 2 个 | **9 个** |
| 2 | ZIP 结构 | 五件套平铺 | **同名文件夹内套五件套** |
| 3 | 中心点 | 面积质心（凹形地块会落到地块外） | **最大内接圆圆心，保证落在地块内** |
| 4 | 中心点显示 | 无 | **地图预览上标出蓝点**，导出的 JPG 不含此点 |
| 5 | 边界图片 | 无 | **新增**：卫星影像 + 红边 + 标注 / 指北针 / 比例尺 |
| 6 | 多区域 | 单 CSV 多块会被连成自交环 | **CSV 空行分隔**，合并成同一记录的多个 part |
| 7 | 保存流程 | 只有 ZIP | **两个文件一起保存**（优先选文件夹，其次逐个另存为，最后下载） |
| 8 | 部署配置 | 硬编码 `tools.liuxs.pro` | **`site.config.json`**，`base` 路径正确前缀化 |
| 9 | 地块面积 | 可留空自动计算 | **可切换「自动计算 / 填入」**，填入时显示与自动计算值的差值和百分比 |
| 10 | 字段代码 | 不显示 | **每个字段标题旁显示 DBF 字段代码** |
| 11 | 使用说明 | 只讲坐标格式 | **补充多区域、面积差异、字段代码、9 个阶段、两个产物** |
| 12 | 命令行端 | 上游版本，输出不一致 | **完全对齐**：9 阶段、同名文件夹 ZIP、多区域、另有 `--jpg` |
| 13 | 缺带号 | 直接报「X 缺失带号」 | **列出 21 个候选带号及推算经纬度**，命令行端报 `zone_candidates` |
| 14 | 带号填写 | 无校验 | **手填带号与坐标自带带号冲突时拦下**（否则 DBF 的 DH 与 .prj 对不上） |
| 15 | 地块代码 | 无校验 | **含路径分隔符时拦下**（否则 ZIP 会变成嵌套目录） |
| 16 | 列序 | 不认经纬度列序写反 | **按数值范围自动纠正**（纬度 18~54、经度 73.62~135） |
