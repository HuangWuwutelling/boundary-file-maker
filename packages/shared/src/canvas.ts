/**
 * 画布抽象。
 *
 * 网页端用浏览器的 Canvas 2D，命令行端用 @napi-rs/canvas，
 * 两者 API 基本一致。这里只声明实际用到的那部分，
 * 让同一份渲染代码在两边跑出一样的结果。
 */

/** 2D 上下文（结构上与浏览器 CanvasRenderingContext2D 兼容） */
export interface CanvasContext {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineJoin: unknown;
  font: string;
  textAlign: unknown;
  textBaseline: unknown;

  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  roundRect(
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
  ): void;
  fill(): void;
  stroke(): void;
  fillText(text: string, x: number, y: number): void;
  drawImage(image: unknown, dx: number, dy: number): void;
  measureText(text: string): {
    width: number;
    actualBoundingBoxAscent: number;
    actualBoundingBoxDescent: number;
  };
}

/** 画布句柄 */
export interface CanvasHandle {
  context: CanvasContext;
  /** 导出 JPEG */
  to_jpeg(quality: number): Promise<Uint8Array>;
}

/**
 * 渲染后端。
 *
 * 浏览器端：createImageBitmap + canvas.toBlob
 * Node 端：  loadImage + canvas.encode
 */
export interface RenderBackend {
  /** 创建指定尺寸的画布 */
  create_canvas(width: number, height: number): CanvasHandle;
  /** 把图片字节解码成可绘制对象 */
  load_image(bytes: Uint8Array): Promise<unknown>;
}
