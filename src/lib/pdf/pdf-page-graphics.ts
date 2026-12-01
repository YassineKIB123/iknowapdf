/** Coordinates are in PDF points in the displayed page, with a top-left origin. */
export interface PdfBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfRule {
  axis: "horizontal" | "vertical";
  position: number;
  start: number;
  end: number;
}

interface OperatorList {
  fnArray: number[];
  argsArray: (unknown[] | null)[];
}

interface Viewport {
  transform: number[];
  width: number;
  height: number;
}

interface PdfJsGeometry {
  OPS: Record<string, number>;
  Util: {
    transform: (a: number[], b: number[]) => number[];
    applyTransform: (point: number[], matrix: number[]) => number[];
    getAxialAlignedBoundingBox: (box: number[], matrix: number[]) => number[];
  };
}

/** Reads image bounds and straight, stroked lines from the bundled PDF.js operator list. */
export function getPageGraphics(list: OperatorList, viewport: Viewport, { OPS, Util }: PdfJsGeometry) {
  const images: PdfBox[] = [];
  const rules: PdfRule[] = [];
  const stack: number[][] = [];
  let matrix = viewport.transform;
  let path: PdfRule[] = [];
  let point: number[] | undefined;
  let firstPoint: number[] | undefined;

  const addImage = (transform: number[]) => {
    const [left, top, right, bottom] = Util.getAxialAlignedBoundingBox([0, 0, 1, 1], transform);
    const x = Math.max(0, left);
    const y = Math.max(0, top);
    const width = Math.min(right, viewport.width) - x;
    const height = Math.min(bottom, viewport.height) - y;
    if (width >= 4 && height >= 4) images.push({ x, y, width, height });
  };

  const addRule = (from: number[], to: number[]) => {
    const [x1, y1] = from;
    const [x2, y2] = to;
    if (Math.abs(y2 - y1) < 0.8 && Math.abs(x2 - x1) >= 12) {
      path.push({ axis: "horizontal", position: (y1 + y2) / 2, start: Math.min(x1, x2), end: Math.max(x1, x2) });
    } else if (Math.abs(x2 - x1) < 0.8 && Math.abs(y2 - y1) >= 6) {
      path.push({ axis: "vertical", position: (x1 + x2) / 2, start: Math.min(y1, y2), end: Math.max(y1, y2) });
    }
  };

  const closePath = () => {
    if (point && firstPoint) addRule(point, firstPoint);
    point = firstPoint;
  };

  const strokeOps = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const closeStrokeOps = new Set([OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const endPathOps = new Set([OPS.fill, OPS.eoFill, OPS.endPath]);

  list.fnArray.forEach((op, index) => {
    const args = list.argsArray[index] ?? [];
    switch (op) {
      case OPS.save:
      case OPS.beginGroup:
      case OPS.paintFormXObjectBegin: {
        stack.push(matrix);
        const transform = op === OPS.beginGroup ? (args[0] as { matrix?: number[] })?.matrix
          : op === OPS.paintFormXObjectBegin ? args[0] as number[] | undefined : undefined;
        if (transform) matrix = Util.transform(matrix, transform);
        break;
      }
      case OPS.restore:
      case OPS.endGroup:
      case OPS.paintFormXObjectEnd:
        matrix = stack.pop() ?? viewport.transform;
        break;
      case OPS.transform:
        matrix = Util.transform(matrix, args as number[]);
        break;
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
        addImage(matrix);
        break;
      case OPS.paintImageXObjectRepeat: {
        const [, scaleX, scaleY, positions] = args as [string, number, number, number[]];
        for (let i = 0; i < positions.length; i += 2) {
          addImage(Util.transform(matrix, [scaleX, 0, 0, scaleY, positions[i], positions[i + 1]]));
        }
        break;
      }
      case OPS.paintInlineImageXObjectGroup: {
        const [, placements] = args as [unknown, { transform: number[] }[]];
        placements.forEach(({ transform }) => addImage(Util.transform(matrix, transform)));
        break;
      }
      case OPS.constructPath: {
        const [commands, coords] = args as [number[], number[]];
        let offset = 0;
        for (const command of commands) {
          if (command === OPS.closePath) {
            closePath();
          } else if (command === OPS.rectangle) {
            const [x, y, w, h] = coords.slice(offset, offset + 4);
            const corners = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map((p) => Util.applyTransform(p, matrix));
            corners.forEach((corner, i) => addRule(corner, corners[(i + 1) % 4]));
            point = firstPoint = corners[0];
            offset += 4;
          } else {
            const count = command === OPS.curveTo ? 6 : command === OPS.curveTo2 || command === OPS.curveTo3 ? 4 : 2;
            const next = Util.applyTransform(coords.slice(offset + count - 2, offset + count), matrix);
            if (command === OPS.moveTo) firstPoint = next;
            if (command === OPS.lineTo && point) addRule(point, next);
            point = next;
            offset += count;
          }
        }
        break;
      }
      default:
        if (strokeOps.has(op) || endPathOps.has(op)) {
          if (closeStrokeOps.has(op)) closePath();
          if (strokeOps.has(op)) for (const rule of path) rules.push(rule);
          path = [];
          point = firstPoint = undefined;
        }
    }
  });
  return { images, rules };
}
