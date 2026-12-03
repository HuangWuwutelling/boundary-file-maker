/** 经纬度 */
export type LonLat = [number, number];

/** 一个环（首尾可重合，也可不闭合） */
export type Ring = LonLat[];

/** 多个多边形，每个多边形是外环 + 可选内环（孔洞） */
export type Polygons = Ring[][];
