const imageReference = /[@＠]图片([0-9]{1,15})(?![0-9])/g;
const outputReference =
  /[@＠][ \t]*(?:(?:图片|圖片|参考图|參考圖|图|圖)(?:[ \t]*#?[ \t]*\d+)?|(?:image|reference)[ \t]*#?[ \t]*\d+)/i;

export function sceneParagraphs(idea: string) {
  return idea
    .split(/\r\n|\r|\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((text) => ({
      text,
      numbers: [
        ...new Set(
          Array.from(text.matchAll(imageReference), (match) =>
            Number(match[1]),
          ),
        ),
      ],
    }));
}

export function removeImageReferences(text: string) {
  return text
    .replace(/[@＠]图片[0-9]{1,15}(?![0-9])(?:[ \t]*的)?[ \t]*/g, "")
    .trim();
}

export function hasOutputReference(text: string) {
  return outputReference.test(text);
}

export function replaceImageReferences(
  text: string,
  describe: (number: number) => string,
) {
  return text.replace(imageReference, (_, value: string) =>
    describe(Number(value)),
  );
}

export function activeImageReference(text: string, caret: number) {
  const query = /[@＠](?:图(?:片)?)?([0-9]{0,15})$/.exec(text.slice(0, caret));
  if (!query) return null;
  const complete = /^[@＠]图片[0-9]{1,15}(?![0-9])/.exec(
    text.slice(query.index),
  );
  return {
    start: query.index,
    end: complete ? Math.max(caret, query.index + complete[0].length) : caret,
    digits: query[1],
  };
}
