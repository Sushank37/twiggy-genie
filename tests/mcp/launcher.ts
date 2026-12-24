export const launcher = `
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
const bin=resolve('node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js')
process.argv=[process.execPath,bin,...JSON.parse(readFileSync(0,'utf8'))]
await import(pathToFileURL(bin).href)
`;
