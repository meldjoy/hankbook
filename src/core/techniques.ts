// Finds the techniques a pattern step exercises and links them to strands, so the
// Barn can count how often each skill gets practiced. Matching is deliberately
// conservative: a strand is linked only on a clear abbreviation or phrase.

export type CraftGuess = 'knit' | 'crochet';

type Rule = { strand: string; re: RegExp };

const knit: Rule[] = [
  { strand: 'knit.shaping.k2tog', re: /\bk\.?\s?2\s?tog\b|\bknit (?:2|two) together\b/i },
  { strand: 'knit.shaping.ssk', re: /\bssk\b|\bslip,? slip,? knit\b|\bsl\.? ?1,? k\.? ?1,? p\.?s\.?s\.?o\b|\bslip (?:1|one),? knit (?:1|one),? pass (?:the )?slip/i },
  { strand: 'knit.shaping.p2tog', re: /\bp\.?\s?2\s?tog\b|\bpurl (?:2|two) together\b/i },
  { strand: 'knit.shaping.k3tog', re: /\bk\.?\s?3\s?tog\b/i },
  { strand: 'knit.shaping.sssk', re: /\bsssk\b/i },
  { strand: 'knit.shaping.cdd', re: /\bcdd\b|\bs2kp\b|\bcentered double decrease\b/i },
  { strand: 'knit.shaping.kfb', re: /\bkfb\b|\bk(?:nit)? (?:1 )?(?:in )?front and back\b|\b3 sts in 1 st\b/i },
  { strand: 'knit.shaping.m1l', re: /\bm1l\b/i },
  { strand: 'knit.shaping.m1r', re: /\bm1r\b/i },
  { strand: 'knit.shaping.wrap-and-turn', re: /\bw&t\b|\bwrap and turn\b|\bshort rows?\b/i },
  { strand: 'knit.stitches.ribbing', re: /\b(?:k\.?\s?\d+,?\s*p\.?\s?\d+,? )?ribbing\b|\bk\.? ?1,? p\.? ?1 rib|\bk\.? ?2,? p\.? ?2 rib/i },
  { strand: 'knit.stitches.seed-stitch', re: /\bseed st(?:itch)?\b|\bmoss st(?:itch)?\b/i },
  { strand: 'knit.stitches.garter', re: /\bgarter st(?:itch)?\b/i },
  { strand: 'knit.stitches.stockinette', re: /\bstockinette\b|\bst\.? st\b|\bstocking st(?:itch)?\b/i },
  { strand: 'knit.stitches.slipped-stitches', re: /\bsl(?:ip)?\.? ?\d? ?(?:st|stitch)?(?:es)? (?:purlwise|knitwise|wyib|wyif)\b|\bslipped st/i },
  { strand: 'knit.lace.yarn-overs', re: /\byo\b|\byarn over\b|\bthread forward\b|\bmake 1\b(?! [lr]\b)|\bo\b,? k\.? ?2 ?tog/i },
  { strand: 'knit.cables.cables-with-a-cable-needle', re: /\bcable needle\b|\bcn\b|\bdpn\b.*\b(?:front|back) of work\b|\bcable twist\b|\bc\d+[fb]\b/i },
  { strand: 'knit.colorwork.stripes', re: /\bstripes?\b/i },
  { strand: 'knit.colorwork.stranded-colorwork', re: /\bstranded\b|\bfair isle\b|\bcarry (?:the )?(?:yarn|color) (?:loosely )?(?:across|behind)\b/i },
  { strand: 'knit.cast-ons.knitted-cast-on', re: /\bknitted cast[- ]on\b|\bknit(?:ting)?[- ]on\b/i },
  { strand: 'knit.cast-ons.long-tail-cast-on', re: /\blong[- ]tail cast[- ]on\b/i },
  { strand: 'knit.cast-ons.standard-bind-off', re: /\bbind off\b|\bcast off\b/i },
  { strand: 'knit.finishing.picking-up-stitches', re: /\bpick up (?:and knit )?\d*\s?sts?\b|\bpick up \d+/i },
  { strand: 'knit.finishing.buttonholes', re: /\bbuttonholes?\b/i },
  { strand: 'knit.finishing.kitchener-stitch', re: /\bkitchener\b|\bgraft(?:ing)?\b/i },
  { strand: 'knit.finishing.three-needle-bind-off', re: /\bthree[- ]needle bind[- ]off\b|\b3[- ]needle bind[- ]off\b/i },
  { strand: 'knit.finishing.mattress-stitch', re: /\bmattress st(?:itch)?\b|\bweave (?:the )?(?:side )?seams?\b/i },
  { strand: 'knit.finishing.weave-in-ends', re: /\bweave in (?:all )?(?:loose )?ends\b|\bdarn in ends\b/i },
  { strand: 'knit.construction.hats-in-the-round', re: /\bin the round\b|\bjoin (?:to work )?in(?:to)? (?:a )?(?:round|rnd)\b/i },
];

const crochet: Rule[] = [
  { strand: 'crochet.foundations.chain', re: /\bch\.? ?\d+\b|\bchain \d+\b|\bch\b/i },
  { strand: 'crochet.foundations.single-crochet', re: /\bs\.? ?c\b|\bsingle crochet\b/i },
  { strand: 'crochet.foundations.half-double-crochet', re: /\bh\.? ?d\.? ?c\b|\bhalf double\b|\bshort double crochet\b|\bs\.? ?d\.? ?c\b/i },
  { strand: 'crochet.foundations.double-crochet', re: /\bd\.? ?c\b|\bdouble crochet\b/i },
  { strand: 'crochet.foundations.tall-stitches', re: /\btr\.? ?c?\b|\btreble\b|\bd\.? ?tr\b/i },
  { strand: 'crochet.foundations.turning-chains', re: /\bch \d+,? turn\b|\bch \d+ to turn\b|\bturning ch\b/i },
  { strand: 'crochet.foundations.magic-ring', re: /\bmagic (?:ring|loop)\b|\badjustable ring\b/i },
  { strand: 'crochet.foundations.working-in-rounds', re: /\bjoin(?:ed)? (?:with sl st )?(?:to form a ring|in(?:to)? (?:a )?ring)\b|\bround\b|\brnd\b/i },
  { strand: 'crochet.foundations.front-and-back-loop-work', re: /\b(?:front|back) loops?\b|\bflo\b|\bblo\b/i },
  { strand: 'crochet.texture.post-stitches', re: /\bfp(?:dc|tr|sc)\b|\bbp(?:dc|tr|sc)\b|\bpost\b/i },
  { strand: 'crochet.texture.bobbles', re: /\bbobbles?\b/i },
  { strand: 'crochet.texture.puffs', re: /\bpuff (?:st(?:itch)?)?\b/i },
  { strand: 'crochet.texture.popcorns', re: /\bpopcorns?\b|\bpc\b/i },
  { strand: 'crochet.shaping.basic-increases-and-decreases', re: /\binc\b|\bdec\b|\bincrease\b|\bdecrease\b|\b2 s\.? ?c in\b|\btog\b/i },
  { strand: 'crochet.colorwork.stripes', re: /\bstripes?\b|\bchange (?:to|colors?)\b|\battach [A-Z][a-z]+\b/i },
  { strand: 'crochet.colorwork.granny-squares', re: /\bgranny\b/i },
  { strand: 'crochet.lace.simple-mesh', re: /\bmesh(?:es)?\b|\bfilet\b/i },
  { strand: 'crochet.construction.joining-motifs', re: /\bjoin (?:the )?(?:squares|motifs)\b|\bsew squares\b/i },
];

export function guessCraft(text: string): CraftGuess | undefined {
  const t = text.toLowerCase();
  const k = (t.match(/\bk\.? ?2 ?tog\b|\bknit\b|\bpurl\b|\bstockinette\b|\bcast on\b|\bknitting needles?\b|\bk \d+, p \d+\b|\bp\.?s\.?s\.?o\b|\bneedles? no\.?/g) ?? []).length;
  const c = (t.match(/\bs\.? ?c\b|\bd\.? ?c\b|\bh\.? ?d\.? ?c\b|\bch \d+\b|\bsl st\b|\bcrochet hook\b|\bhook size\b|\btreble\b|\bdouble crochet\b/g) ?? []).length;
  if (!k && !c) return undefined;
  return k >= c ? 'knit' : 'crochet';
}

// Strands exercised by one step, for the pattern's main craft.
export function techniquesIn(text: string, craft: CraftGuess | undefined): string[] {
  const rules = craft === 'crochet' ? crochet : craft === 'knit' ? knit : [];
  const found = rules.filter((r) => r.re.test(text)).map((r) => r.strand);
  // A specific decrease implies the general one; keep the specific
  return [...new Set(found)];
}
