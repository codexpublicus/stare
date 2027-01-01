// An index in which every case is at the page its file name has, for tests of citations that
// link to an alias's case without reading the index (citations.js's applyPlaces).
import { filePage } from '../public/js/pagekey.js';
import { fileSeq } from '../public/js/pagecases.js';

export const atScanPage = async (slug, folder, file) => ({ page: filePage(file), seq: fileSeq(file), first: fileSeq(file) === 1 });
