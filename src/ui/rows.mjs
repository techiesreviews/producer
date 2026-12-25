// A list of question rows that is drawn again while the keyboard is in it.

/**
 * Call before the rows change; call the returned function after. The focus goes back to the same question. When that one
 * left, it goes to the row now in its place, then to the last row, then to `otherwise`.
 */
export function keepRowFocus(box, otherwise, doc = document) {
  const is = (row) => `${row.dataset.act}|${row.querySelector(".alt__q").lastChild?.data}`;
  const at = [...box.children].indexOf(doc.activeElement);
  if (at < 0) return () => {};
  const was = is(box.children[at]);
  return () => {
    const rows = [...box.children];
    (rows.find((row) => is(row) === was) ?? rows[at] ?? rows.at(-1) ?? otherwise).focus();
  };
}
