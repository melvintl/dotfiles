/**
 * Tests for pi-visual. Run: node pi/agent/extensions/pi-visual/smoke.ts [core] [server] [check] [viewer] [index]
 * (Node 23.6+ strips types; CI uses Node 24 with Chrome and PI_VISUAL_CHECK=1.)
 *
 * Everything runs in throwaway directories under the OS temp dir and on free ports;
 * nothing touches ~/.pi or port 4178. pi only loads index.ts from this directory, so
 * neither this file nor tests/ is ever an extension.
 */
import { cleanup, state } from "./tests/harness.ts";

const suites = ["core", "server", "check", "viewer", "index"];
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : suites;
try {
	for (const name of suites.filter((suite) => wanted.includes(suite))) {
		const suite = (await import(`./tests/${name}.test.ts`)) as { run: () => Promise<void> };
		await suite.run();
	}
} catch (error) {
	state.failures++;
	console.error(error);
} finally {
	cleanup();
}
for (const skipped of state.skipped) console.log(`\nSKIPPED: ${skipped}`);
console.log(`\n${state.passed} passed, ${state.failures} failed`);
// A lingering handle (a watcher, a kept-alive socket) must not hang CI.
process.exit(state.failures ? 1 : 0);
