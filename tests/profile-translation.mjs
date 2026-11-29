/** Simulate a browser translator replacing the text nodes of a React profile stat. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const source = process.env.PERF_SOURCE_ROOT ?? fileURLToPath(new URL('..', import.meta.url));
const {buildSync} = createRequire('/app/package.json')('esbuild');
const {chromium} = createRequire('/tmp/pacestats-perf/package.json')('playwright');
const {outputFiles: [bundle]} = buildSync({
    stdin: {
        resolveDir: source,
        loader: 'tsx',
        contents: `
            import {useState} from 'react';
            import {createRoot} from 'react-dom/client';
            import {Stat} from './app/components/profile/Stat';

            function Fixture() {
                const [rank, setRank] = useState(2);
                const data = {
                    0: {value: rank === -1 ? 3 : 5, ranking: rank},
                    1: {value: 60000, ranking: rank},
                    2: {value: 59000, ranking: rank},
                    3: {value: 20, ranking: rank},
                };
                return <>
                    <button onClick={() => setRank(-1)}>Unranked period</button>
                    <Stat name="Fixture" headUrl="" days={30} category="Nether Enters" data={data}/>
                </>;
            }

            createRoot(document.querySelector('main')).render(<Fixture/>);
        `,
    },
    absWorkingDir: source,
    jsx: 'automatic',
    bundle: true,
    write: false,
});

const browser = await chromium.launch({headless: true});
try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<main></main>');
    await page.addScriptTag({content: bundle.text});
    const quantity = page.getByText('Quantity: 5 (#2)', {exact: true});
    await quantity.waitFor();
    await page.locator('.stat > p').evaluateAll(lines => {
        for (const line of lines) {
            for (const child of [...line.childNodes]) {
                if (child.nodeType !== Node.TEXT_NODE) continue;
                const translated = document.createElement('font');
                translated.textContent = child.textContent;
                child.replaceWith(translated);
            }
        }
    });
    await page.getByRole('button', {name: 'Unranked period'}).click();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    assert.deepEqual(errors, []);
    assert.equal(await page.getByText('Quantity: 3', {exact: true}).count(), 1);
    console.log('Profile stats update after browser translation with no DOM errors');
} finally {
    await browser.close();
}
