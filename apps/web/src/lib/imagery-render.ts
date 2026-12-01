import {
  type CanvasContext,
  type CanvasHandle,
  render_boundary_jpeg as render_shared,
  type RenderBackend,
  type RenderOptions,
} from "@tools/shared";

export type { RenderOptions };

/** 默认画布尺寸 */
export const DEFAULT_CANVAS = { width: 1200, height: 900 };

/** 边界线默认颜色（红） */
export const DEFAULT_BOUNDARY_COLOR = "#dc2626";

/** 浏览器端画布后端 */
const BROWSER_BACKEND: RenderBackend = {
  create_canvas(width: number, height: number): CanvasHandle {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建画布");
    return {
      context: context as unknown as CanvasContext,
      to_jpeg: (quality: number) =>
        new Promise<Uint8Array>((resolve, reject) => {
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                reject(new Error("图片导出失败"));
                return;
              }
              blob.arrayBuffer()
                .then((buffer) => resolve(new Uint8Array(buffer)))
                .catch(reject);
            },
            "image/jpeg",
            quality,
          );
        }),
    };
  },

  async load_image(bytes: Uint8Array): Promise<unknown> {
    // 复制成独立的一段，避免 Blob 引用整块底层缓冲
    const copy = new Uint8Array(bytes);
    return await createImageBitmap(new Blob([copy]));
  },
};

/**
 * 生成边界图片（浏览器端）。
 *
 * 坐标数据只在本机处理，不会上传；唯一联网的是拉取卫星影像瓦片。
 */
export async function render_boundary_jpeg(
  options: RenderOptions,
): Promise<Blob> {
  const data = await render_shared(BROWSER_BACKEND, options);
  return new Blob([data as unknown as BlobPart], { type: "image/jpeg" });
}
