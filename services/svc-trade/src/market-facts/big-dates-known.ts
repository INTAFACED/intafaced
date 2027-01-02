/**
 * The dates as their publishers listed them on 2 January 2027 (Bali). Two things rest on this: a date that stands elsewhere today is told as moved, also after a
 * restart, and while a publisher can't be read there is something to show, with the day it is from.
 *
 * `OMB` comes once a year as a PDF, in September or October for the year after. Nobody reads the new one by itself: put its dates, its address and its
 * SHA-256 here. Until then the app says that no later date is known.
 *
 * Why we may use them, each read on 2 January 2027:
 * - Fed: federalreserve.gov/disclaimer.htm, "information on Board's website is in the public domain and may be copied and distributed without permission.
 *   Please cite to the Board as the source".
 * - OMB: whitehouse.gov/copyright, "government-produced materials appearing on this site are not copyright protected".
 * - BEA: bea.gov/help/faq/147, "may be used or reproduced without specific permission".
 * - ECB: ecb.europa.eu, Disclaimer & copyright, "users of this website may make free use of the information obtained directly from it", accurately and with
 *   the ECB named.
 * - EIA: eia.gov/about/copyrights_reuse.php, "You may use and/or distribute any of our data", with the EIA named.
 * The Bureau of Labor Statistics refuses programs on its own pages, so its dates come from the budget office and nothing here asks it.
 */
export const KNOWN_AT = '2027-01-01T23:45:00.000Z';

/** The day of each decision. The meeting of 26 and 27 October is about strategy and decides no rate. */
export const FED_DAYS = [
  '2027-01-27',
  '2027-03-17',
  '2027-04-28',
  '2027-06-09',
  '2027-07-28',
  '2027-09-15',
  '2027-11-17',
  '2028-01-26',
] as const;

export const ECB_DAYS = [
  '2027-02-04',
  '2027-03-18',
  '2027-04-29',
  '2027-06-10',
  '2027-07-22',
  '2027-09-09',
  '2027-10-28',
  '2027-12-16',
  '2028-02-03',
  '2028-03-23',
  '2028-05-04',
  '2028-06-08',
  '2028-07-20',
  '2028-09-07',
  '2028-10-12',
  '2028-12-07',
] as const;

/** "Personal Income and Outlays", which the Bureau of Economic Analysis gives in UTC. */
export const BEA_MOMENTS = [
  '2027-01-28T13:30:00.000Z',
  '2027-02-25T13:30:00.000Z',
  '2027-03-31T12:30:00.000Z',
  '2027-04-29T12:30:00.000Z',
  '2027-05-27T12:30:00.000Z',
  '2027-06-25T12:30:00.000Z',
  '2027-07-29T12:30:00.000Z',
  '2027-08-25T12:30:00.000Z',
  '2027-09-30T12:30:00.000Z',
  '2027-10-28T12:30:00.000Z',
  '2027-11-24T13:30:00.000Z',
  '2027-12-22T13:30:00.000Z',
] as const;

/** Every Wednesday at 10:30 in New York, but after these weeks: the Friday a week ended, and when its figures come instead. */
export const EIA_INSTEAD = [
  ['2027-01-15', '2027-01-21', '12:00'],
  ['2027-02-12', '2027-02-18', '12:00'],
  ['2027-05-28', '2027-06-03', '12:00'],
  ['2027-07-02', '2027-07-08', '12:00'],
  ['2027-09-03', '2027-09-09', '12:00'],
  ['2027-10-08', '2027-10-14', '12:00'],
  ['2028-01-14', '2028-01-20', '12:00'],
] as const;

export const OMB = {
  url: 'https://www.whitehouse.gov/wp-content/uploads/2026/10/FY2027-PFEI.pdf',
  sha256: '20482c7a2c35871c387c0d86d77d2f63a9e1dcc53ec301b32d331845414bde20',
  cpi: [
    '2027-01-13',
    '2027-02-11',
    '2027-03-10',
    '2027-04-13',
    '2027-05-12',
    '2027-06-10',
    '2027-07-14',
    '2027-08-11',
    '2027-09-14',
    '2027-10-14',
    '2027-11-10',
    '2027-12-10',
  ],
  jobs: [
    '2027-01-08',
    '2027-02-05',
    '2027-03-05',
    '2027-04-02',
    '2027-05-07',
    '2027-06-04',
    '2027-07-02',
    '2027-08-06',
    '2027-09-03',
    '2027-10-08',
    '2027-11-05',
    '2027-12-03',
  ],
} as const;
