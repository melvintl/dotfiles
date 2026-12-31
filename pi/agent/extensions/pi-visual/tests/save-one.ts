/** Child process for the concurrent-publish test: save one page and print its id. */
import { saveVisual } from "../core.ts";
const [dir, title, stamp] = process.argv.slice(2);
const saved = saveVisual(dir, { title, html: `<p>${process.pid}</p>` }, new Date(Number(stamp)));
console.log(saved.id);
