const PLAN_CATALOG_VERSION = 1;

const catalog = {
  free: {
    code: "free",
    version: PLAN_CATALOG_VERSION,
    monthlyPriceCents: 0,
    activeListings: 3,
    imagesPerProperty: 5,
    videoEnabled: false,
    featuredCredits: 0,
    accounts: 1,
  },
  pro: {
    code: "pro",
    version: PLAN_CATALOG_VERSION,
    monthlyPriceCents: 1000,
    activeListings: 20,
    imagesPerProperty: 10,
    videoEnabled: true,
    featuredCredits: 2,
    accounts: 1,
  },
  agency: {
    code: "agency",
    version: PLAN_CATALOG_VERSION,
    monthlyPriceCents: 2500,
    activeListings: 100,
    imagesPerProperty: 10,
    videoEnabled: true,
    featuredCredits: 5,
    accounts: 5,
  },
};

for (const plan of Object.values(catalog)) Object.freeze(plan);

const getPlan = (code) => catalog[code] || null;

const listPlans = () => Object.values(catalog).map((plan) => ({ ...plan }));

module.exports = { PLAN_CATALOG_VERSION, getPlan, listPlans };
