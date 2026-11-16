// Builds two stand-in listing pages shaped like the real sites, so the reader can be tested offline.
// All names, text and numbers are invented.
const reviewsEtsy = (page) => Array.from({ length: 4 }, (_, i) => {
  const n = (page - 1) * 4 + i + 1;
  return `<div class="review-card"><span class="wt-screen-reader-only">${n % 3 === 0 ? 3 : 5} out of 5 stars</span>
    <p class="wt-text-caption">Buyer ${n} Mar ${n}, 2026</p>
    <p id="review-preview-toggle-${n}">Review number ${n}: ${n % 3 === 0 ? 'the tabs were hard to find, and "links" broke' : "easy to set up, great layout"}.</p></div>`;
}).join("");

exports.etsy = (origin) => `<!doctype html><html><head><title>Minimal Digital Planner 2026 - Etsy</title>
<script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org", "@type": "Product", name: "Minimal Digital Planner 2026: Hyperlinked PDF", sku: "1234567890",
  description: "Short description from structured data.",
  image: [`${origin}/img/il_794xN.111_aaa.jpg`, `${origin}/img/il_794xN.222_bbb.jpg`, { "@type": "ImageObject", contentURL: `${origin}/img/il_794xN.333_ccc.jpg` }],
  brand: { "@type": "Brand", name: "PaperNorthStudio" },
  offers: { "@type": "AggregateOffer", lowPrice: "4.50", highPrice: "9.00", priceCurrency: "USD" },
  aggregateRating: { "@type": "AggregateRating", ratingValue: "4.8", reviewCount: 312 },
})}</script></head><body>
<h1 data-buy-box-listing-title>Minimal Digital Planner 2026: Hyperlinked PDF</h1>
<div data-buy-box-region="price"><p>Price: $4.50+</p></div>
<video><source src="${origin}/media/preview.mp4" type="video/mp4"></video>
<div data-product-details-description-text-content>A dated planner for tablets.

Includes 12 monthly tabs, weekly spreads and 20 note templates.</div>
<div id="product-details-content-toggle"><ul><li>Digital download</li><li>Digital file type(s): 1 PDF, 1 ZIP</li></ul></div>
<div id="wt-content-toggle-tags-read-more"><a href="/market/digital_planner">digital planner</a><a href="/market/goodnotes">goodnotes</a></div>
<div id="reviews"><div id="list">${reviewsEtsy(1)}</div>
<nav aria-label="Reviews pagination"><button id="prev" disabled>Previous page</button><button id="next" aria-label="Next page">Next</button></nav></div>
<script>
  let page = 1; const pages = { 2: ${JSON.stringify(reviewsEtsy(2))}, 3: ${JSON.stringify(reviewsEtsy(3))} };
  document.getElementById("next").addEventListener("click", () => { page++; setTimeout(() => { document.getElementById("list").innerHTML = pages[page] || ""; if (page >= 3) document.getElementById("next").disabled = true; }, 30); });
</script></body></html>`;

const amazonReview = (n) => `<div data-hook="review"><span class="a-profile-name">Customer ${n}</span>
  <i data-hook="review-star-rating"><span class="a-icon-alt">${n % 4 === 0 ? "2.0" : "4.0"} out of 5 stars</span></i>
  <a data-hook="review-title"><span class="a-icon-alt">${n % 4 === 0 ? "2.0" : "4.0"} out of 5 stars</span>
<span>Headline ${n}</span></a>
  <span data-hook="review-date">Reviewed in the United States on April ${n}, 2026</span>
  ${n % 2 ? '<span data-hook="avp-badge">Verified Purchase</span>' : ""}
  <span data-hook="review-body"><span>Amazon review ${n}, with a comma and
a second line.</span></span></div>`;

exports.amazon = (origin) => `<!doctype html><html><head><title>Budget Tracker Spreadsheet</title></head><body><div id="dp">
<span id="productTitle"> Budget Tracker Spreadsheet Template </span>
<a id="bylineInfo">Visit the LedgerLeaf Store</a>
<div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$12.99</span></span></div>
<span id="acrPopover" title="4.3 out of 5 stars"></span><span id="acrCustomerReviewText">1,204 ratings</span>
<div id="feature-bullets"><ul><li><span class="a-list-item">Works in common spreadsheet apps</span></li><li><span class="a-list-item">Instant download</span></li></ul></div>
<div id="productDescription">Track income and spending month by month.</div>
<script>var data = {"colorImages":{"initial":[{"hiRes":"${origin}/img/amz-1.jpg","large":"${origin}/img/amz-1-small.jpg"},{"hiRes":"${origin}/img/amz-2.jpg"}]},"videos":[{"url":"${origin}/media/amz.mp4"}]};</script>
${[1, 2].map(amazonReview).join("")}</div></body></html>`;

exports.amazonReviews = (pageNo) => `<!doctype html><html><head><title>Customer reviews</title></head><body><div id="dp"></div>
${pageNo <= 2 ? [pageNo * 10 + 1, pageNo * 10 + 2, pageNo * 10 + 3].map(amazonReview).join("") : ""}</body></html>`;

exports.check = `<!doctype html><html><head><title>Robot Check</title></head><body><form action="/errors/validateCaptcha"><input id="captchacharacters"><button id="solve">Continue</button></form></body></html>`;
exports.signin = `<!doctype html><html><head><title>Sign in</title></head><body><form name="signIn"><input id="ap_email"></form></body></html>`;
exports.gone = `<!doctype html><html><head><title>Page not found</title></head><body><h1>Sorry, this item is unavailable.</h1></body></html>`;
