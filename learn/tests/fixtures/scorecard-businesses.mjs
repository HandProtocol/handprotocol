// Imaginary businesses for the audit scorecard (learn/content/local-audit/
// scorecard.json), each with the score a sensible person would give it and
// why. scorecard-businesses.test.mjs runs them through core.scoreScorecard.
// Nothing here describes a real business.

const yes = (ids) => Object.fromEntries(ids.map((id) => [id, 'y']));

const PROFILE = ['gbp-exists', 'gbp-verified', 'gbp-phone-right', 'gbp-details-true', 'gbp-name', 'gbp-category', 'gbp-photos-real'];
const REVIEWS = ['rev-link', 'rev-count', 'rev-recent', 'rev-replies'];
const SITE = ['site-exists', 'reach-profile-link', 'reach-contact-path', 'reach-phone-tap', 'reach-phone-true', 'reach-hours-true', 'reach-no-leftovers', 'rev-site-link',
  'page-title', 'page-description', 'page-place', 'page-search-console', 'speed-phone-layout', 'speed-https', 'speed-loads'];
const LISTINGS = ['list-match', 'list-social', 'list-bing-apple', 'list-bing-phone', 'list-apple', 'list-apple-phone'];
const SHOP = ['gbp-address-right', 'gbp-pin-right'];
const MOBILE = ['gbp-service-area', 'gbp-address-hidden'];

export const businesses = [
  {
    key: 'A',
    name: 'A. Taco stand with no website, everything else right',
    why: 'It does what the course says matters most (profile, reviews, listings). Missing a site is one big, easy win, not a failing grade.',
    expect: { min: 70, max: 85, first: 'site-exists' },
    answers: { ...yes([...PROFILE, ...REVIEWS, ...LISTINGS, ...SHOP]), 'biz-visit': 'y', 'site-exists': 'n' },
  },
  {
    key: 'B',
    name: 'B. Polished website, not on Google Maps at all',
    why: 'Nobody finds it on the map, where most calls start, and it has no reviews. A good site cannot make up for that: about half marks.',
    expect: { min: 35, max: 55, first: 'gbp-exists' },
    answers: { ...yes([...SITE, ...LISTINGS]), 'gbp-exists': 'n', 'biz-visit': 'n' },
  },
  {
    key: 'C',
    name: 'C. Two-person plumber: verified profile, few reviews, a so-so site',
    why: 'The basics are there but there are clear gaps: roughly half. The untappable phone number on the site comes first.',
    expect: { min: 40, max: 60, first: 'reach-phone-tap' },
    answers: {
      ...yes(['gbp-exists', 'gbp-verified', 'gbp-phone-right', 'gbp-details-true', 'gbp-name', 'gbp-category', ...MOBILE]),
      'biz-visit': 'n', 'gbp-photos-real': 'n',
      'rev-link': 'n', 'rev-count': 'n', 'rev-recent': 'y', 'rev-replies': 'n',
      'site-exists': 'y', 'reach-profile-link': 'y', 'reach-contact-path': 'y', 'reach-hours-true': 'y', 'reach-phone-tap': 'n', 'reach-phone-true': 'u', 'reach-no-leftovers': 'y', 'rev-site-link': 'n',
      'page-title': 'n', 'page-description': 'u', 'page-place': 'y', 'page-search-console': 'n',
      'speed-phone-layout': 'y', 'speed-https': 'y', 'speed-loads': 'u',
      'list-match': 'y', 'list-social': 'u', 'list-bing-apple': 'n', 'list-apple': 'u', 'list-apple-phone': 'u',
    },
  },
  {
    key: 'D',
    name: 'D. Brand-new business: nothing online yet',
    why: 'Close to zero, and the first step is getting on Google Maps, not anything about a website it does not have.',
    expect: { min: 0, max: 15, first: 'gbp-exists' },
    answers: { 'gbp-exists': 'n', 'biz-visit': 'n', 'site-exists': 'n', 'list-match': 'u', 'list-social': 'y', 'list-bing-apple': 'n', 'list-apple': 'n' },
  },
  {
    key: 'E',
    name: 'E. Mobile cleaner doing everything right, home address hidden',
    why: 'Full marks. The street-address question does not apply to a business customers never visit, so it is skipped, not failed.',
    expect: { min: 100, max: 100, first: null },
    answers: { ...yes([...PROFILE, ...REVIEWS, ...SITE, ...LISTINGS, ...MOBILE]), 'biz-visit': 'n' },
  },
  {
    key: 'G',
    name: 'G. Strong profile and reviews, but the website shows an old number and is unreadable on a phone',
    why: 'Most of it is good, but two problems lose callers today. It must not look nearly perfect: the score stops at 79 until they are fixed, and they top the list.',
    expect: { min: 75, max: 79, first: 'reach-phone-true', urgent: 2 },
    answers: {
      ...yes([...PROFILE, ...REVIEWS, ...SITE, ...LISTINGS, ...SHOP]), 'biz-visit': 'y',
      'reach-phone-true': 'n', 'speed-phone-layout': 'n',
    },
  },
];
