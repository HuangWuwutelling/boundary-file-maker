import { type ReactNode, useEffect, useRef, useState } from "react";
import { CircleHelp, ExternalLink, X } from "lucide-react";
// 阶段名单只有一份定义（packages/shared），网页端与命令行端共用，
// 使用说明里显示的名单才不会和实际能选的阶段对不上。
import { STAGES } from "@tools/shared";

interface HelpDialogProps {
  open: boolean;
  onClose: () => void;
}

const CSV_LONLAT = `编号,经度,纬度
1,117.513070,34.307738
2,117.513274,34.309178
3,117.514937,34.309049
4,117.514722,34.305380`;

const CSV_PROJECTED = `编号,X,Y
1,39547228.491,3797916.479
2,39547246.449,3798076.324
3,39547399.598,3798062.844
4,39547381.907,3797655.744`;

/** 同一个地块分两块，中间用空行隔开 */
const CSV_MULTI = `编号,X,Y
1,39547228.491,3797916.479
2,39547246.449,3798076.324
3,39547399.598,3798062.844

1,39546228.491,3797716.479
2,39546246.449,3797876.324
3,39546399.598,3797862.844`;

const SURVEY_SYSTEM_URL = "http://114.251.10.109/page/landuserlogin.html";

/** 界面字段 → DBF 字段代码 */
const FIELD_CODES: ReadonlyArray<readonly [string, string]> = [
  ["地块名称", "DKMC"],
  ["地块代码", "DKDM"],
  ["行政区名称", "XZQMC"],
  ["行政区代码", "XZQDM"],
  ["地块面积", "YDMJ"],
  ["带号", "DH"],
  ["生产日期", "SCRQ"],
  ["生产单位", "SCDW"],
  ["备注", "BZ"],
];

export function HelpButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <CircleHelp className="size-3.5" />
        使用说明
      </button>
      <HelpDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function Section(
  { title, children }: { title: string; children: ReactNode },
) {
  return (
    <section className="mt-4 first:mt-0">
      <h3 className="text-xs font-semibold tracking-tight">{title}</h3>
      <div className="mt-1.5 space-y-1.5 text-xs leading-relaxed text-muted-foreground">
        {children}
      </div>
    </section>
  );
}

function Code({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-md border bg-muted/60 px-3 py-2 font-mono text-[11px] leading-relaxed text-foreground">
      {children}
    </pre>
  );
}

function Key({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
      {children}
    </code>
  );
}

/** 用反引号标记需要高亮的片段，避免 JSX 换行产生的多余空格 */
function Text({ text }: { text: string }) {
  const parts = text.split(/`([^`]+)`/);
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? <Key key={index}>{part}</Key> : part
      )}
    </>
  );
}

export function HelpDialog({ open, onClose }: HelpDialogProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-title"
    >
      <div
        className="absolute inset-0 bg-foreground/40"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border bg-background shadow-xl">
        <div className="flex shrink-0 items-center justify-between border-b px-5 py-3">
          <h2 id="help-title" className="text-sm font-semibold">使用说明</h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="text-muted-foreground transition-colors hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <Section title="支持的数据">
            <ul className="list-disc space-y-1 pl-4">
              <li>
                <Text text="`CSV`：每行 3 列（编号、X、Y），首行可以是标题行，也可以直接是数据（会自动识别）。" />
              </li>
              <li>
                <Text text="分隔符支持逗号、制表符、分号、空格；从 Word 表格复制的坐标可直接粘贴。" />
              </li>
              <li>
                <Text text="只有 X、Y 两列时，会自动补一列序号。" />
              </li>
              <li>
                <Text text="`KML / KMZ`：WGS84 经纬度，支持 Polygon、MultiPolygon、LineString、MultiLineString（含孔洞）；只有 Point 的文件无法生成边界。" />
              </li>
              <li>
                <Text text="可一次选择多个文件（CSV / KML / KMZ 可混选），会合并成同一个地块边界。" />
              </li>
            </ul>
          </Section>

          <Section title="CSV 坐标格式">
            <p>
              <Text text="`两列顺序可以互换`，工具会按数值自动判断哪一列是 X。经纬度小于 200，会自动投影到 CGCS2000 3 度带；投影坐标需为 8 位且前两位是带号（25~45）。" />
            </p>
            <p>
              <Text text="`首尾坐标不必相同`，缺省时会自动闭合。" />
            </p>
            <p>
              <Text text="投影坐标不带带号时，按「地块信息」里的带号补全（默认 38）；改带号会实时重新投影。" />
            </p>
            <p className="pt-1 font-medium text-foreground">经纬度</p>
            <Code>{CSV_LONLAT}</Code>
            <p className="pt-1 font-medium text-foreground">
              投影坐标（X 含带号）
            </p>
            <Code>{CSV_PROJECTED}</Code>
          </Section>

          <Section title="互不相连的多块区域">
            <p>
              <Text text="同一个地块可能有几块互不相连的区域。两种写法都认：`空行` 把它们隔开（Excel 另存的 CSV 里空行会写成 `,,`，同样当分隔符）；或者每块区域用 `重复首点` 的方式单独闭合 —— 后者不会被空行分开，工具按闭合位置（顶点坐标精确重合）切成多段。" />
            </p>
            <p>
              <Text text="KML 不需要标记，每个 `Polygon` 要素自成一块；也可以一个区域一个文件，多选一起传。" />
            </p>
            <p>
              <Text text="最终 shp 里仍然是 `同一条记录的多个 part`，属性表只有一行，不会拆成多行。" />
            </p>
            <Code>{CSV_MULTI}</Code>
          </Section>

          <Section title="洞（外环内部的环）">
            <p>
              <Text text="落在外环内部、绕向逆时针的环是 `洞`：写成内环（逆时针），面积按洞扣除，不算进地块面积。" />
            </p>
            <p>
              <Text text="绕向与包含关系矛盾（里面那段却是顺时针）时会报错，说明是哪一段、怎么改 —— 工具不会自动改你的坐标表。" />
            </p>
          </Section>

          <Section title="问题清单">
            <p>
              <Text text="坐标表有毛病时，左栏顶部会列出问题，地图上标出对应的 `序号`（表格第 1 列的编号），每条写清楚是什么问题、怎么改。" />
            </p>
            <ul className="list-disc space-y-1 pl-4">
              <li>
                <Text text="`自交环`：边界线段互相穿过 —— 挡住生成。" />
              </li>
              <li>
                <Text text="`洞`：外环内部的环 —— 已按洞写出，面积已扣除。" />
              </li>
              <li>
                <Text text="`绕向矛盾`、`两段边界互相穿过` —— 挡住生成。" />
              </li>
            </ul>
            <p>
              <Text text="挡住生成的问题会让「生成边界文件」按钮变灰，改完坐标表再回来生成。" />
            </p>
          </Section>

          <Section title="地块信息">
            <p>
              <Text text="地块名称、地块代码、行政区名称、行政区代码为必填项。带号留空时按坐标自动计算。" />
            </p>
            <p>
              <Text text="地块代码会写进 ZIP 内的文件夹名与文件名，含斜杠、反斜杠、冒号、星号、问号等文件名非法字符时会拦下 —— 否则会生成嵌套目录。" />
            </p>
            <p>
              <Text text="`地块面积`可切换「自动计算」与「填入」。选填入时必须填正数，输入框下方会显示与自动计算值的 `差值和百分比`，不一致时是橙色提示 —— 方便核对面积来源。" />
            </p>
            <p className="pt-1 font-medium text-foreground">
              字段与 DBF 字段代码的对应关系
            </p>
            <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5">
              {FIELD_CODES.map(([label, code]) => (
                <li key={code} className="flex items-baseline gap-1.5">
                  <span>{label}</span>
                  <span className="font-mono text-[10px] text-foreground/70">
                    {code}
                  </span>
                </li>
              ))}
            </ul>
          </Section>

          <Section title="坐标系与带号">
            <p>
              <Text text="投影坐标按 `X=东坐标、Y=北坐标` 解读（GIS 惯例）。部分测量软件导出的是 X=北、Y=东，本工具会自动纠正（东坐标为 7 位时判定为列序反了）。" />
            </p>
            <p>
              <Text text="投影坐标的 X 有两种写法：`8 位整数部分`（如 `39547228.491`）前 2 位就是带号，工具自动识别；`6 位整数部分`（如 `489389.1717`）带号无法从坐标反推，需在「带号」框填写 —— 工具会列出全部 `21 个候选带号`及各自的推算经纬度，拿地名对一下就能定。" />
            </p>
            <p>
              <Text text="`带号每差一档就是 3° 经度`，填错会让地块整体平移几百公里。改完带号请核对「中心点」的经度是否与实际位置对得上 —— 纬度不受带号影响，只有经度会偏。" />
            </p>
            <p>
              <Text text="坐标自带带号时，手填的带号必须与坐标一致，否则拦下 —— 不一致时 DBF 里的 DH 与 .prj、坐标对不上。" />
            </p>
            <p>
              <Text text="输出的 .prj 是 CGCS2000 3 度带带号前缀式（EPSG:4513–4533）：带号 38 对应 EPSG:4526，无前缀等价物是 EPSG:4547。本工具只支持 3 度带（带号 25–45），6 度带数据（带号 13–23）会报「带号不在范围内」。" />
            </p>
          </Section>

          <Section title="调查阶段">
            <p>
              <Text text="共 9 个阶段，不带方案序号：" />
            </p>
            <p className="font-mono text-[11px] text-foreground/80">
              {STAGES.join(" · ")}
            </p>
          </Section>

          <Section title="输出文件">
            <p>
              <Text text="生成 `阶段+地块代码.zip`：同名文件夹内含 CGCS2000 3 度带投影的 Shapefile 五件套（`.shp` `.shx` `.dbf` `.prj` `.cpg`）。" />
            </p>
            <p>
              <Text text="同时生成同名的 `阶段+地块代码.jpg`：卫星影像底图 + `红色`边界，左上角标注阶段与地块代码，右上角指北针，左下角米制比例尺。" />
            </p>
            <p>
              <Text text="生成时优先让你选一个文件夹把两个文件一起写进去；浏览器不支持时逐个「另存为」，再不行就下载到默认目录。" />
            </p>
            <p>
              <Text text="`坐标数据只在本机浏览器中处理，不会上传`。唯一联网的是生成 JPG 时拉取卫星影像瓦片；拉不到时矢量文件照常生成，只是 JPG 出不来。" />
            </p>
          </Section>

          <Section title="相关链接">
            <a
              href={SURVEY_SYSTEM_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-foreground underline underline-offset-4 hover:text-primary"
            >
              全国建设用地土壤环境管理信息系统
              <ExternalLink className="size-3" />
            </a>
          </Section>
        </div>
      </div>
    </div>
  );
}
