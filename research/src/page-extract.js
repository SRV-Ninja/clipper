// Runs INSIDE the listing page (in the app's browser window), not in the app itself.
// It only reads what the page already shows. Each function returns plain data.
// Site layouts change; every value is looked for in several places, most reliable first.
(() => {
  const text = (el) => (el ? (el.innerText || el.textContent || "").replace(/ /g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() : "");
  const first = (...selectors) => {
    for (const s of selectors) {
      const el = document.querySelector(s);
      if (el && text(el)) return el;
    }
    return null;
  };
  const unique = (list) => [...new Set(list.filter(Boolean))];
  const number = (s) => {
    const m = /(\d+(?:[.,]\d+)?)/.exec(String(s || "").replace(/(\d),(\d{3})/g, "$1$2"));
    return m ? Number(m[1].replace(",", ".")) : null;
  };
  const stars = (s) => {
    const m = /(\d(?:[.,]\d)?)\s*(?:out of|von|sur|de|su)\s*5/i.exec(String(s || ""));
    return m ? Number(m[1].replace(",", ".")) : null;
  };

  /** Structured product data that shops publish in the page for search engines. */
  function productData() {
    const found = [];
    const visit = (node) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) return node.forEach(visit);
      const type = [].concat(node["@type"] || []);
      if (type.includes("Product")) found.push(node);
      if (node["@graph"]) visit(node["@graph"]);
    };
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        visit(JSON.parse(s.textContent));
      } catch {}
    }
    return found[0] || null;
  }

  /** What kind of page this is: the listing, a human check, a sign-in page, or something else. */
  function state() {
    const body = text(document.body).slice(0, 4000).toLowerCase();
    const title = document.title.toLowerCase();
    if (document.querySelector('iframe[src*="captcha-delivery.com"], form[action*="validateCaptcha"], #captchacharacters, iframe[src*="recaptcha"], iframe[title*="challenge" i]')
      || /robot check|pardon our interruption|verify you are (a )?human|enter the characters you see|access is temporarily restricted|are you a human/.test(title + " " + body))
      return "check";
    if (document.querySelector('form[name="signIn"], #ap_email, input[name="email"][type="email"]#join_neu_email_field')) return "signin";
    if (/page not found|sorry, this item is unavailable|this listing is no longer available|looking for something\?/.test(title + " " + body.slice(0, 600)) && !productData()) return "missing";
    if (productData() || document.querySelector("#productTitle, #dp, [data-buy-box-listing-title], h1[data-buy-box-listing-title]")) return "listing";
    return document.readyState === "complete" ? "unknown" : "loading";
  }

  /* ---------------- Etsy ---------------- */

  const fullSize = (url) => String(url).replace(/\/il_\d+x[\dN]+\./, "/il_fullxfull.").split("?")[0];
  const imageUrls = (value) => [].concat(value || []).map((v) => (typeof v === "string" ? v : v && (v.contentURL || v.contentUrl || v.url))).filter(Boolean);

  function etsy() {
    const p = productData() || {};
    const offer = [].concat(p.offers || [])[0] || {};
    const priceEl = first('[data-buy-box-region="price"] [data-selector="price-only"]', '[data-buy-box-region="price"] p', '[data-selector="price-only"]', ".wt-text-title-larger");
    const descEl = first("[data-product-details-description-text-content]", "#wt-content-toggle-product-details-read-more", '[data-id="description-text"]');
    const shopEl = first('[data-shop-name]', 'a[href*="/shop/"][class*="shop"]', 'p a[href*="/shop/"]');

    let images = imageUrls(p.image).map(fullSize);
    if (!images.length)
      images = [...document.querySelectorAll('[data-carousel-pane] img, [data-image-id] img, img[data-src-zoom-image], .image-carousel-container img')]
        .map((i) => i.getAttribute("data-src-zoom-image") || i.getAttribute("data-src") || i.src)
        .filter((u) => /etsystatic\.com\/.*\/il_/.test(u || "")).map(fullSize);
    const videos = [...document.querySelectorAll("video source[src], video[src]")].map((v) => v.src).filter((u) => /^https?:/.test(u));

    const rating = p.aggregateRating || {};
    return {
      title: p.name || text(first("h1[data-buy-box-listing-title]", "h1")),
      shop: (p.brand && (p.brand.name || p.brand)) || text(shopEl),
      price: offer.price != null ? String(offer.price) : offer.lowPrice != null ? `${offer.lowPrice}${offer.highPrice && offer.highPrice !== offer.lowPrice ? ` – ${offer.highPrice}` : ""}` : "",
      currency: offer.priceCurrency || "",
      priceShown: text(priceEl).replace(/^price:\s*/i, "").split("\n")[0],
      rating: rating.ratingValue != null ? Number(rating.ratingValue) : null,
      reviewCount: rating.reviewCount != null ? Number(rating.reviewCount) : rating.ratingCount != null ? Number(rating.ratingCount) : null,
      description: text(descEl) || String(p.description || ""),
      details: [...document.querySelectorAll("#product-details-content-toggle li, [data-product-details-highlights] li, ul.wt-block-grid__item li")].map(text).filter(Boolean).slice(0, 40),
      tags: [...document.querySelectorAll('#wt-content-toggle-tags-read-more a, [data-appears-component-name*="tags"] a, a[href*="/market/"]')].map(text).filter((t) => t && t.length < 60).slice(0, 40),
      images: unique(images),
      videos: unique(videos),
    };
  }

  /** Reviews currently shown on an Etsy listing page. */
  function etsyReviews() {
    const out = [];
    const bodies = document.querySelectorAll('[id^="review-preview-toggle"], [id^="review-text"], [data-review-text], .review-card p[class*="break-word"]');
    const seen = new Set();
    for (const b of bodies) {
      const body = text(b);
      if (!body || seen.has(body)) continue;
      // Climb to the smallest block that also holds this review's star rating.
      let card = b.parentElement;
      let rating = null;
      for (let i = 0; i < 8 && card; i++, card = card.parentElement) {
        const input = card.querySelector('input[name="rating"][value], input[name="initial-rating"][value]');
        rating = input ? Number(input.value) : stars(text(card.querySelector('[aria-label*="out of 5"], .wt-screen-reader-only')) || (card.querySelector('[aria-label*="out of 5"]') || {}).ariaLabel);
        if (rating) break;
      }
      const meta = card ? text(card).replace(body, " ") : "";
      const date = /((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2},? \d{4}|\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,? \d{4})/i.exec(meta);
      seen.add(body);
      out.push({ rating: rating || null, date: date ? date[1] : "", title: "", text: body, verified: "" });
    }
    return out;
  }

  /** Moves the Etsy review list to its next page. Returns false when there is no next page. */
  function etsyNextReviews() {
    const scope = document.querySelector('#reviews, [data-reviews-pagination], [data-appears-component-name*="review"]') || document;
    const candidates = [...scope.querySelectorAll('nav a, nav button, [data-reviews-pagination] a, [data-reviews-pagination] button')];
    const next = candidates.find((el) => /next/i.test((el.getAttribute("aria-label") || "") + " " + text(el)) && !el.disabled && el.getAttribute("aria-disabled") !== "true" && !/disabled/.test(el.className));
    if (!next) return false;
    next.scrollIntoView({ block: "center" });
    next.click();
    return true;
  }

  /* ---------------- Amazon ---------------- */

  function amazon() {
    const html = document.documentElement.innerHTML;
    const fromScripts = (re) => unique([...html.matchAll(re)].map((m) => m[1].replace(/\\u002F/gi, "/").replace(/\\\//g, "/")));
    let images = fromScripts(/"hiRes"\s*:\s*"(https?:[^"]+)"/g);
    if (!images.length) images = fromScripts(/"large"\s*:\s*"(https?:[^"]+)"/g);
    if (!images.length) {
      const main = document.querySelector("#landingImage, #imgBlkFront, #ebooksImgBlkFront, #imgTagWrapperId img");
      if (main) images = [main.getAttribute("data-old-hires") || main.src];
    }
    const videos = fromScripts(/"url"\s*:\s*"(https?:[^"]+?\.mp4[^"]*)"/g);
    const priceEl = first("#corePrice_feature_div .a-offscreen", "#corePriceDisplay_desktop_feature_div .a-offscreen", "#kindle-price", "#price_inside_buybox", "#priceblock_ourprice", ".a-price .a-offscreen", "#price");
    const ratingEl = document.querySelector("#acrPopover");
    const p = productData() || {};
    return {
      title: text(first("#productTitle", "#title", "h1")) || p.name || "",
      shop: text(first("#bylineInfo", "#sellerProfileTriggerId", ".author a")).replace(/^(visit the|brand:)\s*/i, "").replace(/\s*store$/i, ""),
      price: number(text(priceEl)) != null ? String(number(text(priceEl))) : "",
      currency: (text(priceEl).match(/[^\d\s.,]+/) || [""])[0],
      priceShown: text(priceEl),
      rating: stars((ratingEl && ratingEl.getAttribute("title")) || text(first('[data-hook="rating-out-of-text"]', "#averageCustomerReviews .a-icon-alt"))),
      reviewCount: number(text(first("#acrCustomerReviewText", '[data-hook="total-review-count"]'))),
      description: [text(first("#productDescription", "#bookDescription_feature_div", "#productDescription_feature_div")), text(document.querySelector("#aplus"))].filter(Boolean).join("\n\n"),
      details: [...document.querySelectorAll("#feature-bullets li span.a-list-item, #productFactsDesktopExpander li, #detailBullets_feature_div li")].map(text).filter(Boolean).slice(0, 40),
      tags: [],
      images,
      videos,
    };
  }

  /** Reviews currently shown on an Amazon listing page or reviews page. */
  function amazonReviews() {
    return [...document.querySelectorAll('[data-hook="review"]')].map((r) => {
      const rating = stars(text(r.querySelector('[data-hook*="review-star-rating"], .review-rating')));
      const titleEl = r.querySelector('[data-hook="review-title"]');
      // The title element repeats the star rating as hidden text; remove that and keep the headline.
      let title = "";
      if (titleEl) {
        const copy = titleEl.cloneNode(true);
        copy.querySelectorAll("i, .a-icon-alt").forEach((n) => n.remove());
        title = text(copy).replace(/^\d(?:[.,]\d)?\s*out of 5 stars\s*/i, "").replace(/\s+/g, " ").trim();
      }
      return {
        rating,
        date: text(r.querySelector('[data-hook="review-date"]')),
        title,
        text: text(r.querySelector('[data-hook="review-body"]')).replace(/\s*Read more$/i, ""),
        verified: r.querySelector('[data-hook="avp-badge"]') ? "yes" : "",
      };
    }).filter((r) => r.text || r.title);
  }

  window.__srv = { state, etsy, etsyReviews, etsyNextReviews, amazon, amazonReviews };
})();
