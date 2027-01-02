// https://stare.pub/collection.json, the collection's figures (src/lib/collection-public.js).
import { collection } from '../lib/collection.js';
import { publicCollection } from '../lib/collection-public.js';

export function GET() {
  return new Response(`${JSON.stringify(publicCollection(collection), null, 2)}\n`);
}
