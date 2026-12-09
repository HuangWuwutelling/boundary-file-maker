import {
  cgcs_to_lonlat,
  type CanvasContext,
  type CanvasHandle,
  type LonLat,
  type ProjectedPoint,
  read_shp_rings,
  type RenderBackend,
} from "@tools/shared";

/**
 * Node 端的画布后端（@napi-rs/canvas）。
 *
 * 与浏览器 Canvas 2D 的 API 基本一致，所以渲染逻辑能和网页端共用一份。
 * 动态引入：没装这个原生依赖时，只有 --jpg 会失败，其他功能照常。
 */
export async function load_node_backend(): Promise<RenderBackend> {
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");

  return {
    create_canvas(width: number, height: number): CanvasHandle {
      const canvas = createCanvas(width, height);
      return {
        context: canvas.getContext("2d") as unknown as CanvasContext,
        // 浏览器 toBlob 的 quality 是 0~1，@napi-rs/canvas 的 encode 是 0~100
        to_jpeg: async (quality: number) =>
          new Uint8Array(
            await canvas.encode("jpeg", Math.round(quality * 100)),
          ),
      };
    },

    async load_image(bytes: Uint8Array): Promise<unknown> {
      return await loadImage(Buffer.from(bytes));
    },
  };
}

/**
 * 从 .shp 主文件读出各 part 的顶点，并转成经纬度
 *
 * 顶点是 CGCS2000 投影坐标；反算回经纬度后，一是可以画影像图，
 * 二是可以把中心经纬度报给用户 —— 带号填错时经度会整整差 3°，
 * 这是最直接的核对手段。
 */
export function shp_rings_to_lonlat(shp: Uint8Array): LonLat[][] {
  return read_shp_rings(shp).map((ring) =>
    ring.map((point) => {
      const [lon, lat] = cgcs_to_lonlat(point.x, point.y);
      return [lon, lat] as LonLat;
    }),
  );
}
