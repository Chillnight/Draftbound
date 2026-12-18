// Only consume the allowlisted image from the book projection, never author
// storage or attachment filenames. A source may be placed many times at
// different sizes; each archive stores its pixel data just once.
export function publicationMedia() {
  const bySource = new Map();
  function resolve(image) {
    let asset = bySource.get(image.src);
    if (!asset) {
      const extension = image.src.startsWith('data:image/jpeg;') ? 'jpeg' : 'png';
      const id = 'image' + (bySource.size + 1);
      asset = { id, path: `media/${id}.${extension}`, mime: 'image/' + extension,
        data: Buffer.from(image.src.slice(image.src.indexOf(',') + 1), 'base64') };
      bySource.set(image.src, asset);
    }
    return asset;
  }
  return { resolve, assets: () => [...bySource.values()] };
}

export const bookImageCss = `
.book-picture{display:block;box-sizing:border-box;clear:both;max-width:100%;margin:0 0 .45em;line-height:0;break-inside:avoid;page-break-inside:avoid}
.book-picture img{display:block;width:100%;height:auto;max-width:100%}
.book-picture.block-center{margin-left:auto;margin-right:auto}
.book-picture.block-right{margin-left:auto}
.book-picture.wrap-left{float:left;margin-right:.65em}
.book-picture.wrap-right{float:right;margin-left:.65em}
.chapter:after{content:"";display:block;clear:both}`;

export function renderBookPicture(image, src, xml, maxHeightMm) {
  // Keep the aspect ratio even when a portrait is taller than the print area.
  const widthCap = maxHeightMm ? `;max-width:${(maxHeightMm * image.widthPx / image.heightPx).toFixed(3)}mm` : '';
  const placement = image.layout === 'block' ? 'block-' + image.align : image.layout;
  return `<div class="book-picture ${placement}" style="width:${image.widthPct}%${widthCap}"><img src="${xml(src)}" alt="${xml(image.alt)}"/></div>`;
}

const drawingNs = 'http://schemas.openxmlformats.org/drawingml/2006/';
const imageRel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
export const wordPictureNamespaces = `xmlns:wp="${drawingNs}wordprocessingDrawing" xmlns:a="${drawingNs}main" xmlns:pic="${drawingNs}picture"`;
export const wordImageRelationship = asset => `<Relationship Id="${asset.id}" Type="${imageRel}" Target="${asset.path}"/>`;

export function wordPictureParagraph(image, asset, occurrence, area, pageBreak, xml) {
  const ratio = image.widthPx / image.heightPx;
  // Word drawing lengths are EMU (635 per twip); reserve a little leading
  // so even very tall inline artwork can fit on a single page.
  const width = Math.min(area.width * image.widthPct / 100, Math.max(1, area.height - 240) * ratio);
  const cx = Math.max(1, Math.round(width * 635)), cy = Math.max(1, Math.round(width / ratio * 635));
  const outerSize = `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>`;
  const properties = `<wp:docPr id="${occurrence}" name="Bild ${occurrence}" descr="${xml(image.alt)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>`;
  const graphic = `<a:graphic><a:graphicData uri="${drawingNs}picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="${asset.id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${asset.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
  const block = image.layout === 'block', left = image.layout === 'wrap-left';
  const drawing = block
    ? `<wp:inline distT="0" distB="0" distL="0" distR="0">${outerSize}${properties}${graphic}</wp:inline>`
    : `<wp:anchor distT="0" distB="0" distL="${left ? 0 : 91440}" distR="${left ? 91440 : 0}" simplePos="0" relativeHeight="${occurrence}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="0"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:align>${left ? 'left' : 'right'}</wp:align></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>${outerSize}<wp:wrapSquare wrapText="${left ? 'right' : 'left'}"/>${properties}${graphic}</wp:anchor>`;
  const spacing = block ? '<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>' : '<w:spacing w:before="0" w:after="0" w:line="1" w:lineRule="exact"/>';
  return `<w:p><w:pPr>${pageBreak}${spacing}<w:ind w:firstLine="0"/><w:jc w:val="${block ? image.align : 'left'}"/></w:pPr><w:r><w:drawing>${drawing}</w:drawing></w:r></w:p>`;
}
