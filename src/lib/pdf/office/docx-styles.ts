import { attr, cssColor, formatNumber, hexToRgba, hslToRgb, isOn, kid, kids, rgbToHsl, twips } from "./ooxml";
import type { Theme } from "./ooxml";

/** Word formatting: properties, styles, table styles and numbering. Lengths in points. */

export interface RunProps {
  font?: string;
  csFont?: string;
  size?: number;
  csSize?: number;
  csBold?: boolean;
  csItalic?: boolean;
  underline?: string;
  underlineColor?: string;
  color?: string;
  highlight?: string;
  shade?: string;
  vert?: string;
  border?: Border;
  spacing?: number;
  raise?: number;
  kern?: number;
  scale?: number;
  rtl?: boolean;
  // Toggles: set in two style levels they cancel out.
  bold?: boolean;
  italic?: boolean;
  caps?: boolean;
  smallCaps?: boolean;
  strike?: boolean;
  hidden?: boolean;
}
const TOGGLES = ["bold", "italic", "caps", "smallCaps", "strike", "hidden"] as const;

export interface Border {
  width: number;
  style: string;
  color: string;
  space: number;
}
/** undefined = not specified, null = explicitly none. */
export type Borders = Partial<Record<"top" | "bottom" | "left" | "right" | "insideH" | "insideV" | "between", Border | null>>;

export interface TabStop {
  at: number;
  type: string;
  leader?: string;
}

export interface ParaProps {
  align?: string;
  left?: number;
  right?: number;
  first?: number;
  before?: number;
  after?: number;
  autoBefore?: boolean;
  autoAfter?: boolean;
  line?: number;
  lineRule?: string;
  contextual?: boolean;
  keepNext?: boolean;
  keepLines?: boolean;
  pageBreakBefore?: boolean;
  widow?: boolean;
  numId?: string;
  level?: number;
  outline?: number;
  borders?: Borders;
  shade?: string | null;
  tabs?: TabStop[];
  rtl?: boolean;
  snapToGrid?: boolean;
}

export interface CellProps {
  borders?: Borders;
  shade?: string | null;
  align?: string;
  padding?: Partial<Record<"top" | "bottom" | "left" | "right", number>>;
}

const HIGHLIGHT: Record<string, string> = { yellow: "#ffff00", green: "#00ff00", cyan: "#00ffff", magenta: "#ff00ff", blue: "#0000ff", red: "#ff0000", darkBlue: "#000080", darkCyan: "#008080", darkGreen: "#008000", darkMagenta: "#800080", darkRed: "#800000", darkYellow: "#808000", darkGray: "#808080", lightGray: "#c0c0c0", black: "#000000", white: "#ffffff" };
const THEME_NAMES: Record<string, string> = { text1: "dk1", text2: "dk2", background1: "lt1", background2: "lt2", dark1: "dk1", dark2: "dk2", light1: "lt1", light2: "lt2", hyperlink: "hlink", followedHyperlink: "folHlink", tx1: "dk1", tx2: "dk2", bg1: "lt1", bg2: "lt2" };
export const themeName = (name: string) => THEME_NAMES[name] ?? name;

const merge = <T extends object>(base: T, extra: Partial<T> | undefined): T => {
  if (!extra) return base;
  const out = { ...base };
  for (const key of Object.keys(extra) as (keyof T)[]) if (extra[key] !== undefined) out[key] = extra[key] as T[keyof T];
  return out;
};

export class WordStyles {
  private readonly styles = new Map<string, Element>();
  private readonly paragraphCache = new Map<string, { para: ParaProps; run: RunProps }>();
  private readonly characterCache = new Map<string, RunProps>();
  private readonly nums = new Map<string, { abstract: string; overrides: Map<number, { start?: number; level?: Element }> }>();
  private readonly abstracts = new Map<string, Map<number, Element>>();
  readonly defaults: { para: ParaProps; run: RunProps };
  readonly defaultParagraph: string;
  readonly defaultTable: string;

  constructor(readonly theme: Theme, styles: Document | null, numbering: Document | null) {
    let paragraph = "";
    let table = "";
    for (const style of kids(styles?.documentElement, "style")) {
      const id = attr(style, "styleId") ?? "";
      this.styles.set(id, style);
      if (/^(1|true|on)$/.test(attr(style, "default") ?? "")) {
        if (attr(style, "type") === "paragraph") paragraph = id;
        if (attr(style, "type") === "table") table = id;
      }
    }
    this.defaultParagraph = paragraph;
    this.defaultTable = table;
    const defaults = kid(styles?.documentElement, "docDefaults");
    this.defaults = { para: this.para(kid(defaults, "pPrDefault", "pPr")), run: { font: "Times New Roman", size: 10, ...this.run(kid(defaults, "rPrDefault", "rPr")) } };

    const links = new Map<string, string>();
    for (const abs of kids(numbering?.documentElement, "abstractNum")) {
      const id = attr(abs, "abstractNumId") ?? "";
      this.abstracts.set(id, new Map(kids(abs, "lvl").map((l) => [Number(attr(l, "ilvl")), l])));
      const link = attr(kid(abs, "styleLink"), "val");
      if (link) links.set(link, id);
    }
    for (const num of kids(numbering?.documentElement, "num")) {
      let abstract = attr(kid(num, "abstractNumId"), "val") ?? "";
      const element = kids(numbering?.documentElement, "abstractNum").find((a) => attr(a, "abstractNumId") === abstract);
      const via = attr(kid(element, "numStyleLink"), "val");
      if (via && links.has(via)) abstract = links.get(via)!;
      const overrides = new Map(
        kids(num, "lvlOverride").map((o) => {
          const start = attr(kid(o, "startOverride"), "val");
          return [Number(attr(o, "ilvl")), { start: start === null ? undefined : Number(start), level: kid(o, "lvl") }] as const;
        })
      );
      this.nums.set(attr(num, "numId") ?? "", { abstract, overrides });
    }
  }

  // --- reading properties ---

  color(element: Element | undefined, name = "color"): string | undefined {
    const themed = attr(element, name === "fill" ? "themeFill" : "themeColor");
    // <w:color> keeps its value in "val"; borders, underlines and shading in "color".
    const own = name === "fill" ? attr(element, "fill") : attr(element, element?.localName === "color" ? "val" : "color");
    if (themed && themed !== "none") {
      const base = this.theme.colors[themeName(themed)];
      if (base) {
        let rgba = hexToRgba(base);
        const tint = attr(element, name === "fill" ? "themeFillTint" : "themeTint");
        const shade = attr(element, name === "fill" ? "themeFillShade" : "themeShade");
        if (tint || shade) {
          const [h, s, l] = rgbToHsl(rgba[0], rgba[1], rgba[2]);
          const v = parseInt((tint ?? shade)!, 16) / 255;
          rgba = [...hslToRgb(h, s, tint ? l * v + (1 - v) : l * v), 1];
        }
        return cssColor(rgba);
      }
    }
    return own && /^[0-9a-f]{6}$/i.test(own) ? `#${own}` : undefined;
  }

  /** Background from w:shd. null = explicitly clear. */
  shading(shd: Element | undefined): string | null | undefined {
    if (!shd) return undefined;
    const pattern = attr(shd, "val") ?? "clear";
    const fill = this.color(shd, "fill");
    const amount = pattern === "solid" ? 1 : Number(pattern.match(/^pct(\d+)$/)?.[1] ?? 0) / 100;
    if (pattern === "nil" || (!fill && amount === 0)) return null;
    if (amount === 0) return fill;
    const front = hexToRgba(this.hex(this.color(shd) ?? "#000000"));
    const back = hexToRgba(this.hex(fill ?? "#ffffff"));
    return cssColor([0, 1, 2].map((i) => front[i] * amount + back[i] * (1 - amount)).concat(1) as [number, number, number, number]);
  }
  private hex(css: string) {
    if (css.startsWith("#")) return css.slice(1);
    return css.match(/\d+/g)!.slice(0, 3).map((v) => Number(v).toString(16).padStart(2, "0")).join("");
  }

  private font(fonts: Element | undefined, slots: string[]): string | undefined {
    for (const slot of slots) {
      const themed = attr(fonts, `${slot}Theme`) ?? (slot === "cs" ? attr(fonts, "cstheme") : null);
      if (themed) return /major/i.test(themed) ? this.theme.major : this.theme.minor;
      const name = attr(fonts, slot);
      if (name) return name;
    }
    return undefined;
  }

  run(rPr: Element | undefined): RunProps {
    const p: RunProps = {};
    for (const e of kids(rPr)) {
      const val = attr(e, "val");
      switch (e.localName) {
        case "rFonts": p.font = this.font(e, ["ascii", "hAnsi"]); p.csFont = this.font(e, ["cs"]); break;
        case "sz": p.size = Number(val) / 2; break;
        case "szCs": p.csSize = Number(val) / 2; break;
        case "b": p.bold = isOn(e); break;
        case "bCs": p.csBold = isOn(e); break;
        case "i": p.italic = isOn(e); break;
        case "iCs": p.csItalic = isOn(e); break;
        case "u": p.underline = val ?? "single"; p.underlineColor = this.color(e); break;
        case "strike": case "dstrike": p.strike = isOn(e) || p.strike; break;
        case "color": p.color = this.color(e) ?? "auto"; break;
        case "highlight": p.highlight = val ? (HIGHLIGHT[val] ?? "none") : undefined; break;
        case "shd": p.shade = this.shading(e) ?? "none"; break;
        case "bdr": p.border = this.border(e) ?? undefined; break;
        case "caps": p.caps = isOn(e); break;
        case "smallCaps": p.smallCaps = isOn(e); break;
        case "vanish": p.hidden = isOn(e); break;
        case "vertAlign": p.vert = val ?? undefined; break;
        case "spacing": p.spacing = twips(val); break;
        case "position": p.raise = Number(val) / 2; break;
        case "kern": p.kern = Number(val) / 2; break;
        case "w": p.scale = Number(val) / 100; break;
        case "rtl": case "cs": p.rtl = isOn(e) || p.rtl; break;
      }
    }
    return p;
  }

  border(e: Element | undefined): Border | null | undefined {
    if (!e) return undefined;
    const val = attr(e, "val") ?? "single";
    if (val === "nil" || val === "none") return null;
    const width = Math.max(0.25, (Number(attr(e, "sz")) || 4) / 8);
    const style = /double|thinThick|thickThin|triple/.test(val) ? "double" : /dash/i.test(val) ? "dashed" : /dot/i.test(val) ? "dotted" : "solid";
    return { width: style === "double" ? Math.max(1.5, val === "double" ? width * 3 : width) : width, style, color: this.color(e) ?? "#000000", space: Number(attr(e, "space")) || 0 };
  }

  borders(holder: Element | undefined): Borders | undefined {
    if (!holder) return undefined;
    const out: Borders = {};
    for (const e of kids(holder)) {
      const side = e.localName === "start" ? "left" : e.localName === "end" ? "right" : e.localName;
      if (/^(top|bottom|left|right|insideH|insideV|between)$/.test(side)) out[side as keyof Borders] = this.border(e);
    }
    return out;
  }

  para(pPr: Element | undefined): ParaProps {
    const p: ParaProps = {};
    for (const e of kids(pPr)) {
      const val = attr(e, "val");
      switch (e.localName) {
        case "jc": p.align = val ?? undefined; break;
        case "ind": {
          const left = attr(e, "left") ?? attr(e, "start");
          const right = attr(e, "right") ?? attr(e, "end");
          const first = attr(e, "firstLine");
          const hanging = attr(e, "hanging");
          if (left !== null) p.left = twips(left);
          if (right !== null) p.right = twips(right);
          if (hanging !== null) p.first = -twips(hanging);
          else if (first !== null) p.first = twips(first);
          break;
        }
        case "spacing": {
          const [before, after, line] = [attr(e, "before"), attr(e, "after"), attr(e, "line")];
          if (before !== null) p.before = twips(before);
          if (after !== null) p.after = twips(after);
          if (attr(e, "beforeAutospacing") !== null) p.autoBefore = /^(1|true|on)$/.test(attr(e, "beforeAutospacing")!);
          if (attr(e, "afterAutospacing") !== null) p.autoAfter = /^(1|true|on)$/.test(attr(e, "afterAutospacing")!);
          if (line !== null) {
            p.lineRule = attr(e, "lineRule") ?? "auto";
            p.line = p.lineRule === "auto" ? Number(line) / 240 : twips(line);
          }
          break;
        }
        case "contextualSpacing": p.contextual = isOn(e); break;
        case "keepNext": p.keepNext = isOn(e); break;
        case "keepLines": p.keepLines = isOn(e); break;
        case "pageBreakBefore": p.pageBreakBefore = isOn(e); break;
        case "widowControl": p.widow = isOn(e); break;
        case "snapToGrid": p.snapToGrid = isOn(e); break;
        case "numPr": {
          const id = attr(kid(e, "numId"), "val");
          const level = attr(kid(e, "ilvl"), "val");
          if (id !== null) p.numId = id;
          if (level !== null) p.level = Number(level);
          break;
        }
        case "outlineLvl": p.outline = Number(val); break;
        case "pBdr": p.borders = this.borders(e); break;
        case "shd": p.shade = this.shading(e); break;
        case "bidi": p.rtl = isOn(e); break;
        case "tabs":
          p.tabs = kids(e, "tab").map((t) => ({ at: twips(attr(t, "pos")), type: attr(t, "val") ?? "left", leader: attr(t, "leader") ?? undefined }));
          break;
      }
    }
    return p;
  }

  mergePara(base: ParaProps, extra: ParaProps | undefined): ParaProps {
    if (!extra) return base;
    const out = merge(base, extra);
    if (extra.tabs && base.tabs) {
      // Later stops add to or clear the earlier ones.
      const kept = base.tabs.filter((t) => !extra.tabs!.some((n) => Math.abs(n.at - t.at) < 0.6));
      out.tabs = [...kept, ...extra.tabs];
    }
    if (extra.borders && base.borders) out.borders = { ...base.borders, ...extra.borders };
    return out;
  }

  // --- styles ---

  private chain(id: string | undefined): Element[] {
    const list: Element[] = [];
    const seen = new Set<string>();
    for (let at = id; at && !seen.has(at); ) {
      seen.add(at);
      const style = this.styles.get(at);
      if (!style) break;
      list.unshift(style);
      at = attr(kid(style, "basedOn"), "val") ?? undefined;
    }
    return list;
  }

  name = (id: string | undefined) => (id ? (attr(kid(this.styles.get(id), "name"), "val") ?? id) : "");

  paragraph(id: string | undefined): { para: ParaProps; run: RunProps } {
    const key = id && this.styles.has(id) ? id : this.defaultParagraph;
    let entry = this.paragraphCache.get(key);
    if (!entry) {
      let para: ParaProps = {};
      let run: RunProps = {};
      for (const style of this.chain(key)) {
        const own = this.para(kid(style, "pPr"));
        if (own.numId !== undefined) {
          own.level ??= this.levelOfStyle(own.numId, attr(style, "styleId") ?? "") ?? 0;
          para = this.mergePara(para, this.levelPara(own.numId, own.level));
        }
        para = this.mergePara(para, own);
        run = merge(run, this.run(kid(style, "rPr")));
      }
      entry = { para, run };
      this.paragraphCache.set(key, entry);
    }
    return entry;
  }

  character(id: string | undefined): RunProps {
    if (!id) return {};
    let run = this.characterCache.get(id);
    if (!run) {
      run = this.chain(id).reduce((acc, style) => merge(acc, this.run(kid(style, "rPr"))), {} as RunProps);
      this.characterCache.set(id, run);
    }
    return run;
  }

  /** Final formatting of a run. Levels: table style, paragraph style, character style, then the run itself. */
  resolveRun(levels: (RunProps | undefined)[], direct: RunProps): RunProps {
    let out: RunProps = { ...this.defaults.run };
    for (const level of levels) out = merge(out, level);
    for (const toggle of TOGGLES) {
      const set = levels.filter((l) => l?.[toggle]).length;
      const any = levels.some((l) => l?.[toggle] !== undefined);
      out[toggle] = any ? set % 2 === 1 || (this.defaults.run[toggle] ?? false) : this.defaults.run[toggle];
    }
    return merge(out, direct);
  }

  // --- table styles ---

  tableChain = (id: string | undefined) => this.chain(id && this.styles.has(id) ? id : this.defaultTable);

  cell(tcPr: Element | undefined): CellProps {
    const margins = kid(tcPr, "tcMar") ?? kid(tcPr, "tblCellMar");
    let padding: CellProps["padding"];
    if (margins) {
      padding = {};
      for (const e of kids(margins)) {
        const side = e.localName === "start" ? "left" : e.localName === "end" ? "right" : e.localName;
        padding[side as "left"] = attr(e, "type") === "nil" ? 0 : twips(attr(e, "w"));
      }
    }
    return { borders: this.borders(kid(tcPr, "tcBorders") ?? kid(tcPr, "tblBorders")), shade: this.shading(kid(tcPr, "shd")), align: attr(kid(tcPr, "vAlign"), "val") ?? undefined, padding };
  }

  // --- numbering ---

  private level(numId: string, level: number): Element | undefined {
    const num = this.nums.get(numId);
    return num ? (num.overrides.get(level)?.level ?? this.abstracts.get(num.abstract)?.get(level)) : undefined;
  }
  private levelOfStyle(numId: string, styleId: string): number | undefined {
    const num = this.nums.get(numId);
    for (const [index, level] of this.abstracts.get(num?.abstract ?? "") ?? []) if (attr(kid(level, "pStyle"), "val") === styleId) return index;
    return undefined;
  }
  levelPara(numId: string, level: number): ParaProps | undefined {
    const element = this.level(numId, level);
    return element ? this.para(kid(element, "pPr")) : undefined;
  }

  private counters = new Map<string, number[]>();
  private started = new Set<string>();

  /** Advances the list and returns the label to print. */
  nextLabel(numId: string, level: number): { text: string; run: RunProps; suffix: string; align: string } | null {
    const num = this.nums.get(numId);
    const element = this.level(numId, level);
    if (!num || !element) return null;
    const start = (l: number) => num.overrides.get(l)?.start ?? Number(attr(kid(this.level(numId, l), "start"), "val") ?? 1);
    let counts = this.counters.get(num.abstract);
    if (!counts) this.counters.set(num.abstract, (counts = []));
    const override = num.overrides.get(level)?.start;
    if (override !== undefined && !this.started.has(`${numId}|${level}`)) counts[level] = override - 1;
    this.started.add(`${numId}|${level}`);
    for (let l = 0; l < level; l++) counts[l] ??= start(l);
    counts[level] = (counts[level] ?? start(level) - 1) + 1;
    for (let l = level + 1; l < 9; l++) {
      const restart = attr(kid(this.level(numId, l), "lvlRestart"), "val");
      if (restart === null || (restart !== "0" && level < Number(restart))) delete counts[l];
    }
    const format = (l: number) => attr(kid(this.level(numId, l), "numFmt"), "val");
    const legal = isOn(kid(element, "isLgl"));
    const text =
      format(level) === "bullet"
        ? (attr(kid(element, "lvlText"), "val") ?? "")
        : (attr(kid(element, "lvlText"), "val") ?? "").replace(/%(\d)/g, (_, d: string) => formatNumber(counts[Number(d) - 1] ?? start(Number(d) - 1), legal ? "decimal" : format(Number(d) - 1)));
    return { text, run: this.run(kid(element, "rPr")), suffix: attr(kid(element, "suff"), "val") ?? "tab", align: attr(kid(element, "lvlJc"), "val") ?? "left" };
  }
}
