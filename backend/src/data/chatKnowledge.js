/**
 * src/data/chatKnowledge.js  --  the knowledge pack behind the in-app assistant.
 *
 * It is the ONLY source of facts the assistant may state about how Waby Loan works:
 *   1. Suggested-question chips and their answers are served straight from here (no model call, no cost).
 *   2. A typed question that clearly matches a topic is answered from here too (matchTopic) -- the free tier.
 *   3. Everything else goes to the model, which is handed the English text of the topics for the applicant's step as its
 *      ONLY grounding (groundingFor), plus the exact UI terms below so it says "CAPPED BY BANK LIMIT", not a paraphrase.
 *
 * Rules for editing this file
 *   - Never write a rate, fee, amount or bank-specific policy here. Bank terms come from the database at request time
 *     (see chatTerms in chatService.js); the page's own engine produces every figure.
 *   - A plain number is fine only when it is 12 or below (a step number, "1 or 2 guarantors"). Values that an admin can change
 *     are written as {retirementAge} / {pensionMaxAge} and filled from the live settings. The test suite enforces this.
 *   - GLOSSARY must equal the matching strings in locales/*.json (the test suite compares them), so the assistant and the
 *     screen always use the same words.
 *   - Bump KNOWLEDGE_VERSION whenever an answer changes (it is returned with the suggestions and is handy in a bug report).
 *   - si / ta text needs a native-speaker review before wide release.
 */
const KNOWLEDGE_VERSION = '2026.10.24-1';
const LANGS = ['en', 'si', 'ta'];
const STEPS = [1, 2, 3, 4, 5];

/** UI terms, copied from locales/*.json (key noted on each line). */
const GLOSSARY = {
  en: {
    cappedBank: 'CAPPED BY BANK LIMIT',                        // card.cappedBank
    cappedDown: 'CAPPED BY DOWN PAYMENT',                      // card.cappedDown
    fixedRate: 'Fixed',                                         // card.rateFixedName
    variableRate: 'Variable',                                   // card.rateVariableName
    primaryFixed: 'PRIMARY FIXED INCOME',                       // step3.primaryFixed
    uploadSlip: 'Upload Slip',                                  // step3.uploadSlip
    tryAgain: 'Try uploading again',                            // step3.ocrTryAgain
    guarantors: 'Guarantors Required',                          // terms.guarantors
    earlySettlement: 'Early Settlement',                        // terms.earlySettlement
    notSpecified: 'Not specified by the bank',                  // terms.notSpecified
    offerLocked: 'Offer locked',                                // step5.offerLocked
    noGuarantor: 'No Guarantors Required',                      // step5.filterNoGuarantor
    fixedOnly: 'Fixed Only',                                    // step5.fixedOnly
    variableOnly: 'Variable Only',                              // step5.variableOnly
  },
  si: {
    cappedBank: 'බැංකු සීමාව මගින් සීමා වේ',
    cappedDown: 'මූලික ගෙවීම මගින් සීමා වේ',
    fixedRate: 'ස්ථාවර',
    variableRate: 'විචල්\u200dය',
    primaryFixed: 'ප්\u200dරධාන ස්ථාවර ආදායම',
    uploadSlip: 'පේ ස්ලිපය උඩුගත කරන්න',
    tryAgain: 'නැවත උඩුගත කිරීමට උත්සාහ කරන්න',
    guarantors: 'අවශ්\u200dය ඇපකරුවන්',
    earlySettlement: 'කල් පිරීමට පෙර ගෙවා අවසන් කිරීම',
    notSpecified: 'බැංකුව සඳහන් කර නැත',
    offerLocked: 'දීමනාව අගුළු දමා ඇත',
    noGuarantor: 'ඇපකරුවන් අවශ්\u200dය නැත',
    fixedOnly: 'ස්ථාවර පමණි',
    variableOnly: 'විචල්\u200dය පමණි',
  },
  ta: {
    cappedBank: 'வங்கி வரம்பால் வரையறுக்கப்பட்டது',
    cappedDown: 'முன்பணத்தால் வரையறுக்கப்பட்டது',
    fixedRate: 'நிலையான',
    variableRate: 'மாறும்',
    primaryFixed: 'முதன்மை நிலையான வருமானம்',
    uploadSlip: 'சம்பளச் சீட்டைப் பதிவேற்றவும்',
    tryAgain: 'மீண்டும் பதிவேற்ற முயற்சிக்கவும்',
    guarantors: 'தேவையான உத்தரவாதியர்',
    earlySettlement: 'முன்கூட்டியே செலுத்தி முடித்தல்',
    notSpecified: 'வங்கி குறிப்பிடவில்லை',
    offerLocked: 'சலுகை பூட்டப்பட்டுள்ளது',
    noGuarantor: 'உத்தரவாததாரர்கள் தேவையில்லை',
    fixedOnly: 'நிலையானது மட்டும்',
    variableOnly: 'மாறக்கூடியது மட்டும்',
  },
};
/** Locale key behind each glossary entry -- used only by the test that keeps the two in sync. */
const GLOSSARY_LOCALE_KEYS = {
  cappedBank: 'card.cappedBank', cappedDown: 'card.cappedDown', fixedRate: 'card.rateFixedName', variableRate: 'card.rateVariableName',
  primaryFixed: 'step3.primaryFixed', uploadSlip: 'step3.uploadSlip', tryAgain: 'step3.ocrTryAgain', guarantors: 'terms.guarantors',
  earlySettlement: 'terms.earlySettlement', notSpecified: 'terms.notSpecified', offerLocked: 'step5.offerLocked',
  noGuarantor: 'step5.filterNoGuarantor', fixedOnly: 'step5.fixedOnly', variableOnly: 'step5.variableOnly',
};

/** What the page may send in `reasonCodes` (what it is currently showing the applicant) and what each means to the model. */
const REASON_CODES = {
  capped_bank_product: 'A bank card shows CAPPED BY BANK LIMIT because the bank\'s maximum for that product is below the applicant\'s target amount.',
  capped_bank_capacity: 'A bank card shows CAPPED BY BANK LIMIT because that bank\'s repayment-capacity rules, rate and term allow less than the applicant\'s target amount.',
  capped_asset: 'A card is capped by the asset / down payment (vehicle or property value).',
  capped_request: 'The applicant moved the amount slider, so the cards show the requested amount rather than each bank\'s maximum.',
  ineligible_age_max: 'A bank is not shown because the applicant\'s age at the end of the loan would exceed that product\'s limit.',
  ineligible_age_min: 'A bank is not shown because the applicant is below that product\'s minimum age.',
  ineligible_retirement: 'A bank is not shown because the loan term would run past the retirement-age policy.',
  ineligible_min_loan: 'A bank is not shown because its minimum loan amount is above the amount the applicant asked for.',
  ineligible_other: 'Some banks are not shown for eligibility reasons listed under "why aren\'t other banks shown".',
  ocr_rate_limited: 'Payslip scanning is busy or has hit its limit; the applicant should enter figures manually or retry later.',
  ocr_failed: 'The payslip could not be read automatically; the applicant should enter figures manually or re-upload a clearer image.',
  offers_locked: 'Some offers are locked until the applicant verifies their phone number or continues with Google.',
  settlement_mode: 'The applicant is settling existing loans, so their existing obligations are not counted against capacity.',
};

const T = (en, si, ta) => ({ en, si, ta });

/**
 * Topic: { id, steps (which steps it applies to; [] = every step), q (chip label), a (answer), uses (glossary keys the answer must
 * contain, checked by tests), kw (match phrases: en / rom = Singlish + Tanglish / si / ta), actions (buttons shown under the answer) }.
 */
const TOPICS = [
  {
    id: 'how-it-works', steps: [1],
    q: T('How does this work?', 'මෙය ක්\u200dරියා කරන්නේ කෙසේද?', 'இது எப்படி வேலை செய்கிறது?'),
    a: T(
      'You choose a loan type, tell us about your profile and income, set the loan details, and then compare the banks that fit you, with each bank\'s estimated maximum loan, rate, monthly instalment (EMI) and total cost. It takes a few minutes, and nothing here is an approval: the bank makes the final decision.',
      'ඔබ ණය වර්ගයක් තෝරා, ඔබේ පැතිකඩ සහ ආදායම ඇතුළත් කර, ණය විස්තර සකසන්න. ඉන්පසු ඔබට ගැළපෙන බැංකු, ඒ ඒ බැංකුවේ ඇස්තමේන්තුගත උපරිම ණය මුදල, පොලී අනුපාතය, මාසික වාරිකය (EMI) සහ මුළු පිරිවැය සමඟ සංසන්දනය කරන්න. මෙයට විනාඩි කිහිපයක් ගත වේ; මෙහි පෙන්වන්නේ අනුමැතියක් නොවේ — අවසන් තීරණය ගන්නේ බැංකුවයි.',
      'நீங்கள் கடன் வகையைத் தேர்ந்தெடுத்து, உங்கள் சுயவிவரம் மற்றும் வருமானத்தைக் கொடுத்து, கடன் விவரங்களை அமைத்தால், உங்களுக்குப் பொருந்தும் வங்கிகளை அவற்றின் மதிப்பிடப்பட்ட அதிகபட்ச கடன், வட்டி விகிதம், மாதத் தவணை (EMI), மொத்தச் செலவு ஆகியவற்றுடன் ஒப்பிடலாம். இதற்குச் சில நிமிடங்களே ஆகும்; இங்கே காட்டப்படுவது ஒப்புதல் அல்ல — இறுதி முடிவை வங்கியே எடுக்கும்.'),
    uses: [],
    kw: {
      en: ['how does this work', 'how it works', 'what is waby', 'what is this app', 'how to use'],
      rom: ['meka wada karanne kohomada', 'meka kohomada wada karanne', 'idhu eppadi velai seyyum', 'eppadi payanpaduthuvathu'],
      si: ['ක්\u200dරියා කරන්නේ කෙසේ', 'භාවිත කරන්නේ කෙසේ'],
      ta: ['எப்படி வேலை', 'எப்படிப் பயன்படுத்த'],
    },
    actions: [],
  },
  {
    id: 'eligible-sectors', steps: [1, 2],
    q: T('Which sectors can apply?', 'කුමන අංශවලට අයදුම් කළ හැකිද?', 'எந்தத் துறைகள் விண்ணப்பிக்கலாம்?'),
    a: T(
      'Waby Loan covers Government, Semi-Government and Private-sector employees, Self-Employed applicants, and pensioners for Pension loans. Each bank product accepts specific sectors, so Step 5 only shows the banks whose rules match the sector and occupation you choose in Step 2.',
      'Waby Loan මගින් රාජ්\u200dය, අර්ධ රාජ්\u200dය සහ පෞද්ගලික අංශයේ සේවකයන්ට, ස්වයං රැකියා කරන්නන්ට සහ විශ්\u200dරාම වැටුප් ණය සඳහා විශ්\u200dරාමිකයන්ට සේවා සපයයි. එක් එක් බැංකු නිෂ්පාදනය පිළිගන්නේ නිශ්චිත අංශ පමණි; එබැවින් 5 වන පියවරේ පෙන්වන්නේ ඔබ 2 වන පියවරේ තෝරන අංශයට සහ රැකියාවට ගැළපෙන බැංකු පමණි.',
      'Waby Loan அரசு, அரை-அரசு, தனியார் துறை ஊழியர்கள், சுயதொழில் செய்பவர்கள், மற்றும் ஓய்வூதியக் கடன்களுக்கான ஓய்வூதியதாரர்களுக்கு உதவுகிறது. ஒவ்வொரு வங்கித் தயாரிப்பும் குறிப்பிட்ட துறைகளையே ஏற்கும்; எனவே படி 2-இல் நீங்கள் தேர்ந்தெடுக்கும் துறை மற்றும் தொழிலுக்குப் பொருந்தும் வங்கிகள் மட்டுமே படி 5-இல் காட்டப்படும்.'),
    uses: [],
    kw: {
      en: ['which sectors', 'what sectors', 'who can apply', 'eligible sector', 'self employed can', 'government employee', 'private sector'],
      rom: ['mona sector walata', 'koi sector', 'kawuruda apply karanna puluwan', 'yaarellam vinnappikkalam', 'enna thurai'],
      si: ['කුමන අංශ', 'අංශවලට අයදුම්', 'කවුරුන්ට අයදුම්'],
      ta: ['எந்தத் துறை', 'யார் விண்ணப்பிக்க'],
    },
    actions: [],
  },
  {
    id: 'age-limits', steps: [2, 4],
    q: T('How do age limits work?', 'වයස් සීමා ක්\u200dරියා කරන්නේ කෙසේද?', 'வயது வரம்புகள் எப்படி செயல்படுகின்றன?'),
    a: T(
      'Every bank product sets its own minimum age and a maximum age at the end of the loan. We add your chosen term to your age and check it against each product. Your retirement age is pre-filled from your sector (usually {retirementAge}; pension loans use {pensionMaxAge}) and you can edit it. If a bank is missing from your results, Step 5 explains why, for example a higher minimum age or an age limit that the loan would pass.',
      'සෑම බැංකු නිෂ්පාදනයක්ම තමන්ගේම අවම වයස සහ ණය අවසන් වන විට උපරිම වයස නියම කරයි. ඔබේ වයසට ඔබ තෝරන කාලය එකතු කර එය එක් එක් නිෂ්පාදනයට සසඳමු. ඔබේ විශ්\u200dරාම වයස ඔබේ අංශය අනුව ස්වයංක්\u200dරීයව පුරවයි (සාමාන්\u200dයයෙන් {retirementAge}; විශ්\u200dරාම වැටුප් ණය සඳහා {pensionMaxAge}) — ඔබට එය සංස්කරණය කළ හැක. ඔබේ ප්\u200dරතිඵලවල බැංකුවක් නොපෙන්වන්නේ නම්, 5 වන පියවරේ හේතුව (උදා: ඉහළ අවම වයසක් හෝ ණය අවසන් වන විට වයස් සීමාව ඉක්මවීම) දක්වයි.',
      'ஒவ்வொரு வங்கித் தயாரிப்பும் தனக்கே உரிய குறைந்தபட்ச வயதையும், கடன் முடியும்போதான அதிகபட்ச வயதையும் நிர்ணயிக்கிறது. உங்கள் வயதுடன் நீங்கள் தேர்ந்தெடுத்த காலத்தைச் சேர்த்து ஒவ்வொரு தயாரிப்புடனும் சரிபார்க்கிறோம். உங்கள் ஓய்வு வயது உங்கள் துறையின் அடிப்படையில் முன்கூட்டியே நிரப்பப்படும் (பொதுவாக {retirementAge}; ஓய்வூதியக் கடன்களுக்கு {pensionMaxAge}) — அதை நீங்கள் திருத்தலாம். உங்கள் முடிவுகளில் ஒரு வங்கி இல்லையெனில், படி 5-இல் காரணம் (உதாரணம்: அதிக குறைந்தபட்ச வயது அல்லது கடன் முடியும்போது வயது வரம்பைத் தாண்டுதல்) விளக்கப்படும்.'),
    uses: [],
    kw: {
      en: ['age limit', 'age limits', 'minimum age', 'maximum age', 'retirement age', 'age at maturity', 'too old', 'too young'],
      rom: ['wayasa seema', 'wayasa kiyada', 'age eka madi', 'vayathu varambu', 'vayasu ellai', 'retire wayasa'],
      si: ['වයස් සීමා', 'වයස් සීමාව', 'අවම වයස', 'විශ්\u200dරාම වයස'],
      ta: ['வயது வரம்பு', 'குறைந்தபட்ச வயது', 'ஓய்வு வயது'],
    },
    actions: [],
  },
  {
    id: 'approved-employers', steps: [2],
    q: T('What is an approved employer?', 'අනුමත සේවායෝජකයා යනු කුමක්ද?', 'அங்கீகரிக்கப்பட்ட வேலையளிப்பவர் என்றால் என்ன?'),
    a: T(
      'Some banks keep a list of approved (preferred) employers and may give better terms to staff of those companies. Type or pick your employer in Step 2 and we check it automatically; offers that benefit from it are marked PREFERRED EMPLOYER. It is optional: if your employer is not on a bank\'s list you can still compare that bank, just without the preferred-employer benefit.',
      'සමහර බැංකු අනුමත (ප්\u200dරමුඛ) සේවායෝජක ලැයිස්තුවක් තබාගෙන, එම සමාගම්වල සේවකයන්ට වඩා හොඳ කොන්දේසි ලබා දිය හැක. 2 වන පියවරේ ඔබේ සේවායෝජකයා ටයිප් කරන්න හෝ තෝරන්න; අපි එය ස්වයංක්\u200dරීයව පරීක්ෂා කරමු. ඊට ප්\u200dරයෝජන ලබන දීමනා “ප්\u200dරමුඛ සේවායෝජකයා” ලෙස සලකුණු කෙරේ. මෙය අත්\u200dයවශ්\u200dය නොවේ: ඔබේ සේවායෝජකයා බැංකුවක ලැයිස්තුවේ නොමැති නම්, එම බැංකුව ඒ ප්\u200dරතිලාභයකින් තොරව සංසන්දනය කළ හැක.',
      'சில வங்கிகள் அங்கீகரிக்கப்பட்ட (விருப்பமான) வேலையளிப்பவர்களின் பட்டியலை வைத்திருக்கும்; அந்த நிறுவனங்களின் ஊழியர்களுக்கு சிறந்த நிபந்தனைகளை வழங்கலாம். படி 2-இல் உங்கள் வேலையளிப்பவரைத் தட்டச்சு செய்யவும் அல்லது தேர்ந்தெடுக்கவும்; நாங்கள் தானாகச் சரிபார்ப்போம். அதனால் பயனடையும் சலுகைகள் “விருப்பமான வேலையளிப்பவர்” எனக் குறிக்கப்படும். இது கட்டாயமில்லை: உங்கள் வேலையளிப்பவர் ஒரு வங்கியின் பட்டியலில் இல்லாவிட்டாலும், அந்த வங்கியை அந்தப் பலன் இல்லாமல் ஒப்பிடலாம்.'),
    uses: [],
    kw: {
      en: ['approved employer', 'preferred employer', 'employer list', 'company list', 'my employer not listed', 'employer not in the list'],
      rom: ['approved employer kiyanne mokakda', 'sevayojakaya', 'company eka list eke ne', 'employer list eke naththe', 'velaiyalippavar'],
      si: ['අනුමත සේවායෝජක', 'ප්\u200dරමුඛ සේවායෝජක', 'සේවායෝජකයා ලැයිස්තුවේ'],
      ta: ['அங்கீகரிக்கப்பட்ட வேலையளிப்பவர்', 'விருப்பமான வேலையளிப்பவர்', 'வேலையளிப்பவர் பட்டியல்'],
    },
    actions: [],
  },
  {
    id: 'why-fixed-locked', steps: [3],
    q: T('Why is my Basic Salary locked?', 'මගේ මූලික වැටුප අගුළු දමා ඇත්තේ ඇයි?', 'என் அடிப்படைச் சம்பளம் ஏன் பூட்டப்பட்டுள்ளது?'),
    a: T(
      'After your payslip is read, the Fixed lines (your Basic Salary and the fixed allowances and deductions, such as EPF) are locked so the figures stay exactly as printed on the payslip, because banks rely on verified amounts. If one looks wrong, re-upload a clearer payslip, or switch to Enter Manually and type your own figures. Non-Fixed lines, such as varying allowances and overtime, stay editable.',
      'ඔබේ වැටුප් පත්\u200dරය කියවූ පසු, ස්ථාවර පේළි (මූලික වැටුප සහ EPF වැනි ස්ථාවර දීමනා සහ අඩු කිරීම්) අගුළු දමයි; බැංකු රඳා සිටින්නේ තහවුරු කළ මුදල් මත බැවින් අගයන් වැටුප් පත්\u200dරයේ මුද්\u200dරිත පරිදිම පවතී. කිසිවක් වැරදි නම්, වඩා පැහැදිලි වැටුප් පත්\u200dරයක් නැවත උඩුගත කරන්න, නැතහොත් “අතින් ඇතුළත් කරන්න” වෙත මාරු වී ඔබේ අගයන් ටයිප් කරන්න. අස්ථාවර පේළි (වෙනස් වන දීමනා සහ අතිකාල වැනි) සංස්කරණය කළ හැකිව පවතී.',
      'உங்கள் சம்பளச் சீட்டு படிக்கப்பட்ட பிறகு, நிலையான வரிகள் (அடிப்படைச் சம்பளம் மற்றும் EPF போன்ற நிலையான கொடுப்பனவுகள், பிடித்தங்கள்) பூட்டப்படும்; வங்கிகள் சரிபார்க்கப்பட்ட தொகைகளையே நம்புவதால், மதிப்புகள் சீட்டில் அச்சிடப்பட்டபடியே இருக்கும். ஏதாவது தவறாகத் தெரிந்தால், தெளிவான சீட்டை மீண்டும் பதிவேற்றவும், அல்லது “கைமுறையாக உள்ளிடு” என்பதற்கு மாறி உங்கள் மதிப்புகளைத் தட்டச்சு செய்யவும். மாறுபடும் கொடுப்பனவுகள், ஓவர்டைம் போன்ற நிலையற்ற வரிகளைத் திருத்தலாம்.'),
    uses: [],
    kw: {
      en: ['basic salary locked', 'why is my basic', 'salary locked', 'locked', 'cannot edit', "can't edit", 'read only', 'frozen', 'fixed amount', 'why fixed'],
      rom: ['salary eka lock', 'basic eka edit karanna be', 'basic eka lock', 'lock wela', 'edit karanna ba', 'sambalam poottu', 'edit panna mudiyala', 'poottu pottirukku'],
      si: ['අගුළු', 'සංස්කරණය කළ නොහැක', 'මූලික වැටුප'],
      ta: ['பூட்டப்பட்ட', '*பூட்டு', 'திருத்த முடியாது', 'அடிப்படைச் சம்பளம்'],
    },
    actions: [{ actionType: 'reupload_payslip' }],
  },
  {
    id: 'reupload-payslip', steps: [3],
    q: T('How do I upload my payslip again?', 'වැටුප් පත්\u200dරය නැවත උඩුගත කරන්නේ කෙසේද?', 'சம்பளச் சீட்டை மீண்டும் பதிவேற்றுவது எப்படி?'),
    a: T(
      'Open Upload Slip, choose a clear, flat, well-lit and uncropped photo or scan, and wait for the reading to finish. If scanning is busy or has reached its limit, you will see a notice with a Try uploading again button; you can also use Enter Manually and type your figures. Your payslip is read only for this calculation and is not saved.',
      'පේ ස්ලිපය උඩුගත කරන්න තෝරා, පැහැදිලි, සමතලා, හොඳ ආලෝකයක් ඇති, කැපී නොගිය ඡායාරූපයක් හෝ ස්කෑන් එකක් තෝරා කියවීම අවසන් වන තුරු රැඳී සිටින්න. ස්කෑන් කිරීම කාර්යබහුල නම් හෝ සීමාවට ළඟා වී ඇත්නම්, “නැවත උඩුගත කිරීමට උත්සාහ කරන්න” බොත්තම සහිත දැනුම්දීමක් පෙනේ; “අතින් ඇතුළත් කරන්න” භාවිත කර ඔබේ අගයන් ටයිප් කිරීමටද හැක. ඔබේ වැටුප් පත්\u200dරය කියවන්නේ මෙම ගණනය සඳහා පමණි; එය සුරකින්නේ නැත.',
      'சம்பளச் சீட்டைப் பதிவேற்றவும் என்பதைத் திறந்து, தெளிவான, தட்டையான, நல்ல வெளிச்சமுள்ள, வெட்டப்படாத புகைப்படம் அல்லது ஸ்கேனைத் தேர்ந்தெடுத்து, படிப்பு முடியும் வரை காத்திருக்கவும். ஸ்கேன் செய்வது பரபரப்பாக இருந்தாலோ வரம்பை எட்டியிருந்தாலோ, “மீண்டும் பதிவேற்ற முயற்சிக்கவும்” பொத்தானுடன் ஓர் அறிவிப்பு தோன்றும்; “கைமுறையாக உள்ளிடு” பயன்படுத்தி உங்கள் மதிப்புகளைத் தட்டச்சும் செய்யலாம். உங்கள் சீட்டு இந்தக் கணக்கீட்டிற்கு மட்டுமே படிக்கப்படுகிறது; அது சேமிக்கப்படுவதில்லை.'),
    uses: ['uploadSlip', 'tryAgain'],
    kw: {
      en: ['upload again', 're-upload', 'reupload', 'upload my payslip', 'upload payslip', 'scan again', 'wrong figures', 'read wrong', 'ocr'],
      rom: ['payslip eka nawatha upload', 'upload karanna epa', 'nawatha upload', 'payslip eka mulu', 'meendum upload', 'payslip upload panna'],
      si: ['නැවත උඩුගත', 'වැටුප් පත්\u200dරය උඩුගත'],
      ta: ['மீண்டும் பதிவேற்ற', 'சம்பளச் சீட்டைப் பதிவேற்ற'],
    },
    actions: [{ actionType: 'reupload_payslip' }],
  },
  {
    id: 'overtime-nonfixed', steps: [3],
    q: T('How are overtime and other income treated?', 'අතිකාල සහ වෙනත් ආදායම් සලකන්නේ කෙසේද?', 'ஓவர்டைம் மற்றும் பிற வருமானம் எப்படிக் கருதப்படுகிறது?'),
    a: T(
      'Monthly OT and other income are optional, and they are not counted the same way by every bank product: some count OT toward your income, some do not, and some accept only certain types. We apply each product\'s own rule automatically, so your result can differ from bank to bank. If your OT varies, enter a realistic monthly average rather than your best month. Banks usually ask for payslips or statements to support it when you apply.',
      'මාසික අතිකාල (OT) සහ වෙනත් ආදායම් විකල්ප වන අතර, සෑම බැංකු නිෂ්පාදනයක්ම ඒවා එකම ආකාරයෙන් නොසලකයි: සමහරක් OT ඔබේ ආදායමට ඇතුළත් කරයි, සමහරක් නොකරයි, තවත් සමහරක් නිශ්චිත වර්ග පමණක් පිළිගනී. අපි එක් එක් නිෂ්පාදනයේ නීතිය ස්වයංක්\u200dරීයව යොදමු; එබැවින් ඔබේ ප්\u200dරතිඵලය බැංකුවෙන් බැංකුවට වෙනස් විය හැක. ඔබේ OT වෙනස් වේ නම්, ඔබේ හොඳම මාසය නොව යථාර්ථවාදී මාසික සාමාන්\u200dයයක් ඇතුළත් කරන්න. අයදුම් කරන විට බැංකු සාමාන්\u200dයයෙන් එය සනාථ කිරීමට වැටුප් පත් හෝ ප්\u200dරකාශන ඉල්ලයි.',
      'மாத ஓவர்டைம் (OT) மற்றும் பிற வருமானம் விருப்பத்திற்குரியவை; எல்லா வங்கித் தயாரிப்புகளும் அவற்றை ஒரே விதமாகக் கணக்கிடுவதில்லை: சில OT-ஐ உங்கள் வருமானத்தில் சேர்க்கும், சில சேர்க்காது, சில குறிப்பிட்ட வகைகளை மட்டுமே ஏற்கும். ஒவ்வொரு தயாரிப்பின் விதியையும் நாங்கள் தானாகப் பயன்படுத்துவதால், உங்கள் முடிவு வங்கிக்கு வங்கி மாறலாம். உங்கள் OT மாறுபடுமானால், உங்கள் சிறந்த மாதத்தை அல்ல, நடைமுறைக்கு ஏற்ற மாதச் சராசரியை உள்ளிடவும். நீங்கள் விண்ணப்பிக்கும்போது வங்கிகள் பொதுவாக அதை நிரூபிக்கச் சம்பளச் சீட்டுகள் அல்லது கணக்கு அறிக்கைகளைக் கேட்கும்.'),
    uses: [],
    kw: {
      en: ['*overtime', ' ot ', 'other income', 'non fixed', 'non-fixed', 'allowance', 'bonus', 'commission', 'variable income'],
      rom: ['ot eka', 'overtime eka', 'ot ganna', 'additional income', 'overtime panam', 'ot count wenawada'],
      si: ['*අතිකාල', 'වෙනත් ආදායම', 'අස්ථාවර'],
      ta: ['*ஓவர்டைம்', 'பிற வருமானம்', 'நிலையற்ற'],
    },
    actions: [],
  },
  {
    id: 'ocr-limit', steps: [3],
    q: T('Why is payslip scanning unavailable?', 'වැටුප් පත්\u200dර ස්කෑන් කිරීම නොමැත්තේ ඇයි?', 'சம்பளச் சீட்டு ஸ்கேன் ஏன் கிடைக்கவில்லை?'),
    a: T(
      'Payslip scanning uses a shared AI service with a daily allowance, so it can be busy or reach its limit. When that happens no figures are filled in and nothing is lost: enter your income and deductions below, or try uploading again later.',
      'වැටුප් පත්\u200dර ස්කෑන් කිරීම භාවිත කරන්නේ දෛනික සීමාවක් සහිත හවුල් AI සේවාවකි; එබැවින් එය කාර්යබහුල විය හැක, නැතහොත් සීමාවට ළඟා විය හැක. එසේ වූ විට කිසිදු අගයක් පුරවන්නේ නැත, කිසිවක් නැති වන්නේද නැත: ඔබේ ආදායම සහ අඩු කිරීම් පහතින් ඇතුළත් කරන්න, නැතහොත් පසුව නැවත උඩුගත කර බලන්න.',
      'சம்பளச் சீட்டு ஸ்கேன் தினசரி வரம்புள்ள பகிரப்பட்ட AI சேவையைப் பயன்படுத்துகிறது; எனவே அது பரபரப்பாக இருக்கலாம் அல்லது வரம்பை எட்டலாம். அப்படி நேர்ந்தால் எந்த மதிப்பும் நிரப்பப்படாது, எதுவும் இழக்கப்படாது: கீழே உங்கள் வருமானம் மற்றும் பிடித்தங்களை உள்ளிடவும், அல்லது பின்னர் மீண்டும் பதிவேற்ற முயற்சிக்கவும்.'),
    uses: [],
    kw: {
      en: ['scanning busy', 'scanning unavailable', 'limit reached', 'ocr not working', 'scan not working', 'daily limit', 'busy'],
      rom: ['scan wenne na', 'scan karanna ba', 'scan eka wada na', 'scan seyya mudiyala'],
      si: ['ස්කෑන් කිරීම', 'කාර්යබහුල'],
      ta: ['ஸ்கேன் வேலை', 'ஸ்கேன் கிடைக்க'],
    },
    actions: [],
  },
  {
    id: 'privacy-payslip', steps: [3],
    q: T('Is my payslip saved?', 'මගේ වැටුප් පත්\u200dරය සුරකිනවාද?', 'என் சம்பளச் சீட்டு சேமிக்கப்படுகிறதா?'),
    a: T(
      'No. Your payslip image is sent to Google\'s AI only to read the figures for this eligibility check, and it is not stored by Waby Loan. The figures are used only for this calculation. Please do not type your NIC, passwords or bank account numbers into this chat.',
      'නැත. ඔබේ වැටුප් පත්\u200dර රූපය Google AI වෙත යවන්නේ මෙම සුදුසුකම් පරීක්ෂාව සඳහා අගයන් කියවීමට පමණි; Waby Loan එය ගබඩා කරන්නේ නැත. අගයන් භාවිත වන්නේ මෙම ගණනය සඳහා පමණි. කරුණාකර ඔබේ NIC, මුරපද හෝ බැංකු ගිණුම් අංක මෙම චැට් එකට ටයිප් නොකරන්න.',
      'இல்லை. உங்கள் சம்பளச் சீட்டுப் படம் இந்தத் தகுதிச் சரிபார்ப்பிற்கான மதிப்புகளைப் படிக்க மட்டுமே Google AI-க்கு அனுப்பப்படுகிறது; Waby Loan அதைச் சேமிப்பதில்லை. மதிப்புகள் இந்தக் கணக்கீட்டிற்கு மட்டுமே பயன்படுத்தப்படுகின்றன. தயவுசெய்து உங்கள் NIC, கடவுச்சொற்கள் அல்லது வங்கிக் கணக்கு எண்களை இந்த அரட்டையில் தட்டச்சு செய்ய வேண்டாம்.'),
    uses: [],
    kw: {
      en: ['is my payslip saved', 'payslip stored', 'privacy', 'is my data safe', 'data saved', 'my data', 'stored'],
      rom: ['payslip eka save wenawada', 'data save wenawada', 'private da', 'payslip save aagumaa'],
      si: ['සුරකිනවාද', 'පෞද්ගලිකත්වය', 'දත්ත ආරක්ෂිත'],
      ta: ['சேமிக்கப்படுகிறதா', 'தனியுரிமை', 'தரவு பாதுகாப்பு'],
    },
    actions: [],
  },
  {
    id: 'capped-by-bank-limit', steps: [4, 5],
    q: T('What does "Capped by bank limit" mean?', '“බැංකු සීමාව මගින් සීමා වේ” යන්නෙන් අදහස් කරන්නේ කුමක්ද?', '“வங்கி வரம்பால் வரையறுக்கப்பட்டது” என்றால் என்ன?'),
    a: T(
      'CAPPED BY BANK LIMIT appears on a bank\'s card when the amount you are aiming for is higher than what that bank can offer you. Either it is the most the bank allows for that product, or it is the most your repayment capacity, the rate and the term allow for that bank. Other banks may offer more, so compare cards at your target amount. CAPPED BY DOWN PAYMENT is different: it means the vehicle or property value and your down payment limit the amount.',
      '“බැංකු සීමාව මගින් සීමා වේ” බැංකුවක කාඩ්පතේ පෙනෙන්නේ ඔබ ඉලක්ක කරන මුදල එම බැංකුවට ඔබට ලබා දිය හැකි මුදලට වඩා වැඩි වූ විටය. එය එම නිෂ්පාදනය සඳහා බැංකුව ඉඩ දෙන උපරිමය විය හැක, නැතහොත් ඔබේ ආපසු ගෙවීමේ හැකියාව, පොලී අනුපාතය සහ කාලය අනුව එම බැංකුවට ලබා දිය හැකි උපරිමය විය හැක. වෙනත් බැංකු වැඩි මුදලක් දිය හැකි බැවින්, ඔබේ ඉලක්ක මුදලේදී කාඩ්පත් සංසන්දනය කරන්න. “මූලික ගෙවීම මගින් සීමා වේ” වෙනස් ය: එයින් අදහස් වන්නේ වාහනයේ හෝ දේපළේ වටිනාකම සහ ඔබේ මූලික ගෙවීම මුදල සීමා කරන බවයි.',
      'நீங்கள் இலக்கு வைத்த தொகை, அந்த வங்கி உங்களுக்கு வழங்கக்கூடியதை விட அதிகமாக இருக்கும்போது வங்கியின் அட்டையில் “வங்கி வரம்பால் வரையறுக்கப்பட்டது” தோன்றும். அது அந்தத் தயாரிப்புக்கு வங்கி அனுமதிக்கும் அதிகபட்சமாக இருக்கலாம்; அல்லது உங்கள் திருப்பிச் செலுத்தும் திறன், வட்டி விகிதம், காலம் ஆகியவற்றால் அந்த வங்கி வழங்கக்கூடிய அதிகபட்சமாக இருக்கலாம். வேறு வங்கிகள் அதிகமாக வழங்கக்கூடும்; எனவே உங்கள் இலக்குத் தொகையில் அட்டைகளை ஒப்பிடுங்கள். “முன்பணத்தால் வரையறுக்கப்பட்டது” வேறு: வாகனம் அல்லது சொத்தின் மதிப்பும் உங்கள் முன்பணமும் தொகையைக் கட்டுப்படுத்துகின்றன என்று பொருள்.'),
    uses: ['cappedBank', 'cappedDown'],
    kw: {
      en: ['capped by bank limit', 'capped', 'bank limit', 'bank ceiling', 'why is the amount lower', 'lower than my target', 'less than i asked'],
      rom: ['capped kiyanne mokakda', 'bank limit eka', 'bank seema', 'mokakda me capped', 'capped wela', 'amount eka adu', 'varambu endral enna'],
      si: ['බැංකු සීමාව', 'සීමා වේ', 'සීමා වී'],
      ta: ['வங்கி வரம்பு', 'வரையறுக்கப்பட்டது', 'வரம்பால்'],
    },
    actions: [],
  },
  {
    id: 'fixed-vs-variable', steps: [4, 5],
    q: T('Fixed vs Variable rates: what is the difference?', 'ස්ථාවර සහ විචල්\u200dය අනුපාත: වෙනස කුමක්ද?', 'நிலையான vs மாறும் விகிதங்கள்: வேறுபாடு என்ன?'),
    a: T(
      'A Fixed rate is locked for the whole term, so your monthly instalment (EMI) stays the same. A Variable rate floats: it is a benchmark rate such as AWPLR (the Average Weighted Prime Lending Rate) plus the bank\'s margin, so the EMI can go up or down when the bank revises it. Fixed gives certainty; Variable can start lower but carries the risk of rates rising. Use the Fixed Only or Variable Only filter on Step 5 to compare them separately.',
      'ස්ථාවර අනුපාතයක් සම්පූර්ණ කාලය සඳහාම ස්ථාවර වන බැවින් ඔබේ මාසික වාරිකය (EMI) එලෙසම පවතී. විචල්\u200dය අනුපාතයක් වෙනස් වේ: එය AWPLR (සාමාන්\u200dය බර තැබූ ප්\u200dරමුඛ ණය අනුපාතය) වැනි මිණුම් අනුපාතයකට බැංකුවේ ආන්තිකය එකතු වූවකි; එබැවින් බැංකුව එය සංශෝධනය කරන විට EMI ඉහළ හෝ පහළ යා හැක. ස්ථාවර අනුපාතය සහතික බවක් දෙයි; විචල්\u200dය අනුපාතය පහළින් ආරම්භ විය හැකි නමුත් පොලී අනුපාත ඉහළ යාමේ අවදානම ඇත. 5 වන පියවරේ “ස්ථාවර පමණි” හෝ “විචල්\u200dය පමණි” පෙරහන භාවිතයෙන් ඒවා වෙන වෙනම සසඳන්න.',
      'நிலையான விகிதம் முழு காலத்திற்கும் பூட்டப்படும்; அதனால் உங்கள் மாதத் தவணை (EMI) மாறாது. மாறும் விகிதம் மாறக்கூடியது: அது AWPLR (சராசரி எடையிடப்பட்ட முதன்மைக் கடன் வட்டி விகிதம்) போன்ற அளவுகோல் விகிதத்துடன் வங்கியின் விளிம்பைச் சேர்த்தது; எனவே வங்கி அதைத் திருத்தும்போது EMI கூடலாம் அல்லது குறையலாம். நிலையான விகிதம் உறுதியைத் தரும்; மாறும் விகிதம் குறைவாகத் தொடங்கலாம், ஆனால் விகிதங்கள் உயரும் அபாயம் உண்டு. படி 5-இல் “நிலையானது மட்டும்” அல்லது “மாறக்கூடியது மட்டும்” வடிகட்டியைப் பயன்படுத்தி இரண்டையும் தனித்தனியாக ஒப்பிடலாம்.'),
    uses: ['fixedOnly', 'variableOnly'],
    kw: {
      en: ['fixed vs variable', 'fixed or variable', 'fixed rate', 'variable rate', 'awplr', 'floating rate', 'which rate is better', 'difference between fixed'],
      rom: ['fixed ekai variable ekai', 'fixed variable wenasa', 'fixed rate eka', 'variable rate eka', 'awplr kiyanne', 'nilaiyana maarum vithi'],
      si: ['ස්ථාවර සහ විචල්\u200dය', 'ස්ථාවර අනුපාත', 'විචල්\u200dය අනුපාත'],
      ta: ['நிலையான மற்றும் மாறும்', 'நிலையான விகிதம்', 'மாறும் விகிதம்'],
    },
    actions: [],
  },
  {
    id: 'doc-charges', steps: [5],
    q: T('What are document charges?', 'ලේඛන ගාස්තු යනු කුමක්ද?', 'ஆவணக் கட்டணங்கள் என்றால் என்ன?'),
    a: T(
      'A document charge is a one-time fee a bank charges to process the loan. Banks set it differently: as a percentage of the loan amount (sometimes within a minimum and maximum) or as a flat fee. We include it in each offer\'s total cost so offers can be compared fairly, and it is recalculated when you move the amount slider.',
      'ලේඛන ගාස්තුව යනු ණය සැකසීම සඳහා බැංකුවක් අය කරන එක් වරක් පමණක් වන ගාස්තුවකි. බැංකු එය වෙනස් ආකාරවලින් නියම කරයි: ණය මුදලේ ප්\u200dරතිශතයක් ලෙස (සමහර විට අවම සහ උපරිම සීමාවක් තුළ) හෝ ස්ථාවර ගාස්තුවක් ලෙස. දීමනා සාධාරණව සැසඳීමට අපි එය එක් එක් දීමනාවේ මුළු පිරිවැයට ඇතුළත් කරමු; ඔබ මුදල් ස්ලයිඩරය චලනය කරන විට එය නැවත ගණනය වේ.',
      'ஆவணக் கட்டணம் என்பது கடனைச் செயலாக்க வங்கி வசூலிக்கும் ஒருமுறைக் கட்டணம். வங்கிகள் அதை வெவ்வேறு விதமாக நிர்ணயிக்கின்றன: கடன் தொகையின் சதவீதமாக (சில நேரங்களில் குறைந்தபட்ச, அதிகபட்ச வரம்புக்குள்) அல்லது நிலையான கட்டணமாக. சலுகைகளை நியாயமாக ஒப்பிட, ஒவ்வொரு சலுகையின் மொத்தச் செலவிலும் அதைச் சேர்க்கிறோம்; நீங்கள் தொகை ஸ்லைடரை நகர்த்தும்போது அது மீண்டும் கணக்கிடப்படும்.'),
    uses: [],
    kw: {
      en: ['document charge', 'doc charge', 'processing fee', 'documentation fee', 'upfront fee', 'one time fee', 'legal fee'],
      rom: ['document charge eka', 'doc charge kiyanne', 'lekhana gaasthu', 'aavana kattanam'],
      si: ['ලේඛන ගාස්තු', 'ලේඛන ගාස්තුව'],
      ta: ['ஆவணக் கட்டண', 'செயலாக்கக் கட்டண'],
    },
    actions: [],
  },
  {
    id: 'early-settlement', steps: [5],
    q: T('Can I settle the loan early?', 'ණය කල් පිරීමට පෙර ගෙවා අවසන් කළ හැකිද?', 'கடனை முன்கூட்டியே செலுத்தி முடிக்கலாமா?'),
    a: T(
      'Early settlement means paying the loan off before the term ends. Each bank decides whether it is allowed and whether it charges a fee, usually a percentage of the outstanding balance. The Compare table shows this under Early Settlement. If it says Not specified by the bank, that bank has not published its policy, so please ask the bank before you apply. A 0% fee means no charge.',
      'කල් පිරීමට පෙර ගෙවා අවසන් කිරීම යනු ණය කාලය අවසන් වීමට පෙර ණය සම්පූර්ණයෙන් ගෙවීමයි. එය ඉඩ ඇත්ද, ගාස්තුවක් අය කරන්නේද (සාමාන්\u200dයයෙන් හිඟ ශේෂයෙන් ප්\u200dරතිශතයක්) යන්න එක් එක් බැංකුව තීරණය කරයි. සංසන්දන වගුවේ “කල් පිරීමට පෙර ගෙවා අවසන් කිරීම” යටතේ මෙය පෙන්වයි. “බැංකුව සඳහන් කර නැත” යැයි පෙන්වන්නේ නම්, එම බැංකුව තම ප්\u200dරතිපත්තිය පළ කර නැත; එබැවින් අයදුම් කිරීමට පෙර බැංකුවෙන් විමසන්න. 0% ගාස්තුවක් යනු අය කිරීමක් නැති බවයි.',
      'முன்கூட்டியே செலுத்தி முடித்தல் என்பது கடன் காலம் முடிவதற்கு முன் கடனை முழுமையாகச் செலுத்துவதாகும். அது அனுமதிக்கப்படுகிறதா, கட்டணம் உண்டா (பொதுவாக நிலுவைத் தொகையின் சதவீதம்) என்பதை ஒவ்வொரு வங்கியும் தீர்மானிக்கிறது. ஒப்பீட்டு அட்டவணையில் “முன்கூட்டியே செலுத்தி முடித்தல்” என்பதன் கீழ் இது காட்டப்படும். “வங்கி குறிப்பிடவில்லை” என்றால், அந்த வங்கி தன் கொள்கையை வெளியிடவில்லை; எனவே விண்ணப்பிக்கும் முன் வங்கியிடம் கேளுங்கள். 0% கட்டணம் என்றால் கட்டணம் இல்லை.'),
    uses: ['earlySettlement', 'notSpecified'],
    kw: {
      en: ['early settlement', 'settle early', 'settle my loan', 'settle the loan', 'settle loan', 'pay off early', 'pay the loan off', 'pay early', 'prepay', '*prepayment', 'close the loan early', 'foreclose'],
      rom: ['early settlement eka', 'kalin gewanna', 'kal pirimata pera', 'loan eka kalin geweemata', 'munkoottiye mudikka'],
      si: ['කල් පිරීමට පෙර', 'කල් පිරෙන්න පෙර', 'කලින් ගෙවා'],
      ta: ['முன்கூட்டியே செலுத்தி', 'முன்கூட்டியே முடிக்க'],
    },
    actions: [],
  },
  {
    id: 'guarantor', steps: [5],
    q: T('Do I need a guarantor?', 'මට ඇපකරුවෙකු අවශ්\u200dයද?', 'எனக்கு உத்தரவாதியர் தேவையா?'),
    a: T(
      'It depends on the bank and product: some need 1 or 2 guarantors, others none. Each offer shows this under Guarantors Required, and the filter No Guarantors Required hides the ones that need them. The bank decides who qualifies as a guarantor and will ask for their details and documents when you apply.',
      'එය බැංකුව සහ නිෂ්පාදනය අනුව වෙනස් වේ: සමහරක් සඳහා ඇපකරුවන් 1ක් හෝ 2ක් අවශ්\u200dය වන අතර, තවත් ඒවාට අවශ්\u200dය නැත. සෑම දීමනාවකම මෙය “අවශ්\u200dය ඇපකරුවන්” යටතේ පෙන්වන අතර, “ඇපකරුවන් අවශ්\u200dය නැත” පෙරහනෙන් ඇපකරුවන් අවශ්\u200dය ඒවා සඟවයි. ඇපකරුවෙකු ලෙස සුදුසුකම් ලබන්නේ කවුදැයි බැංකුව තීරණය කරන අතර, ඔබ අයදුම් කරන විට ඔවුන්ගේ විස්තර සහ ලේඛන ඉල්ලයි.',
      'இது வங்கி மற்றும் தயாரிப்பைப் பொறுத்தது: சிலவற்றுக்கு 1 அல்லது 2 உத்தரவாதியர் தேவை, சிலவற்றுக்குத் தேவையில்லை. ஒவ்வொரு சலுகையும் இதை “தேவையான உத்தரவாதியர்” என்பதன் கீழ் காட்டும்; “உத்தரவாததாரர்கள் தேவையில்லை” வடிகட்டி அவர்கள் தேவைப்படுபவற்றை மறைக்கும். யார் உத்தரவாதியராகத் தகுதி பெறுவார் என்பதை வங்கி தீர்மானிக்கும்; நீங்கள் விண்ணப்பிக்கும்போது அவர்களின் விவரங்களையும் ஆவணங்களையும் கேட்கும்.'),
    uses: ['guarantors', 'noGuarantor'],
    kw: {
      en: ['*guarantor', '*guarantors', 'surety', 'need a guarantor', 'co signer', 'cosigner'],
      rom: ['guarantor kenek ona da', '*apakaru', '*apakaruwa', 'guarantor onada', 'uththaravathi'],
      si: ['*ඇපකරු'],
      ta: ['*உத்தரவாதி', '*உத்தரவாத'],
    },
    actions: [],
  },
  {
    id: 'required-documents', steps: [5],
    q: T('Which documents will the bank ask for?', 'බැංකුව ඉල්ලන ලේඛන මොනවාද?', 'வங்கி என்னென்ன ஆவணங்களைக் கேட்கும்?'),
    a: T(
      'Each bank sets its own list when you apply, and Waby Loan does not collect documents. Generally, salaried applicants are asked for recent payslips and bank statements; self-employed applicants for bank statements and business registration documents; pensioners for a pension payment book or bank statement. The bank will confirm the exact list.',
      'ඔබ අයදුම් කරන විට එක් එක් බැංකුව තමන්ගේම ලැයිස්තුව නියම කරන අතර, Waby Loan ලේඛන රැස් කරන්නේ නැත. සාමාන්\u200dයයෙන්, වැටුප් ලබන අයදුම්කරුවන්ගෙන් මෑත කාලීන වැටුප් පත් සහ බැංකු ප්\u200dරකාශන ඉල්ලයි; ස්වයං රැකියා කරන්නන්ගෙන් බැංකු ප්\u200dරකාශන සහ ව්\u200dයාපාර ලියාපදිංචි ලේඛන; විශ්\u200dරාමිකයන්ගෙන් විශ්\u200dරාම වැටුප් ගෙවීම් පොත හෝ බැංකු ප්\u200dරකාශනයක්. නිවැරදි ලැයිස්තුව බැංකුව තහවුරු කරයි.',
      'நீங்கள் விண்ணப்பிக்கும்போது ஒவ்வொரு வங்கியும் தன் பட்டியலை நிர்ணயிக்கும்; Waby Loan ஆவணங்களைச் சேகரிப்பதில்லை. பொதுவாக, சம்பளம் பெறுபவர்களிடம் அண்மைய சம்பளச் சீட்டுகள், வங்கி அறிக்கைகள்; சுயதொழில் செய்பவர்களிடம் வங்கி அறிக்கைகள், வணிகப் பதிவு ஆவணங்கள்; ஓய்வூதியதாரர்களிடம் ஓய்வூதியக் கொடுப்பனவுப் புத்தகம் அல்லது வங்கி அறிக்கை கேட்கப்படும். சரியான பட்டியலை வங்கி உறுதிப்படுத்தும்.'),
    uses: [],
    kw: {
      en: ['documents', 'required documents', 'what documents', 'papers needed', 'which documents', 'what do i need to apply'],
      rom: ['mona documents ona', 'documents mokakda', 'lekhana mokakda', 'ena aavanangal', 'enna aavanam'],
      si: ['ලේඛන මොනවාද', 'අවශ්\u200dය ලේඛන'],
      ta: ['என்ன ஆவணங்கள்', 'தேவையான ஆவணங்கள்'],
    },
    actions: [],
  },
  {
    id: 'locked-offers', steps: [5],
    q: T('Why are some offers locked?', 'සමහර දීමනා අගුළු දමා ඇත්තේ ඇයි?', 'சில சலுகைகள் ஏன் பூட்டப்பட்டுள்ளன?'),
    a: T(
      'You see your best-value offers first. The rest show as Offer locked until you verify your phone number or continue with Google; after that every offer is shown in full. Nothing is charged for verifying.',
      'ඔබට මුලින් පෙනෙන්නේ ඔබේ හොඳම වටිනාකම් සහිත දීමනා ය. ඔබ ඔබේ දුරකථන අංකය තහවුරු කරන තෙක් හෝ Google සමඟ ඉදිරියට යන තෙක් ඉතිරි ඒවා “දීමනාව අගුළු දමා ඇත” ලෙස පෙනේ; ඉන්පසු සෑම දීමනාවක්ම සම්පූර්ණයෙන් පෙන්වයි. තහවුරු කිරීම සඳහා කිසිදු මුදලක් අය නොකෙරේ.',
      'முதலில் உங்களுக்கு மிகச் சிறந்த மதிப்புள்ள சலுகைகள் காட்டப்படும். உங்கள் தொலைபேசி எண்ணைச் சரிபார்க்கும் வரை அல்லது Google மூலம் தொடரும் வரை மற்றவை “சலுகை பூட்டப்பட்டுள்ளது” எனக் காட்டப்படும்; அதன் பிறகு ஒவ்வொரு சலுகையும் முழுமையாகக் காட்டப்படும். சரிபார்ப்பதற்குக் கட்டணம் இல்லை.'),
    uses: ['offerLocked'],
    kw: {
      en: ['offer locked', 'locked offers', 'unlock', 'why locked', 'see more offers', 'hidden offers', 'verify phone'],
      rom: ['offer lock wela', 'unlock karanna', 'offers lock', 'salugai poottu'],
      si: ['දීමනා අගුළු', 'අගුළු හරින්න'],
      ta: ['சலுகை பூட்டப்பட்ட', 'பூட்டைத் திற'],
    },
    actions: [],
  },
  {
    id: 'indicative', steps: [],
    q: T('Is this an approval?', 'මෙය අනුමැතියක්ද?', 'இது ஒப்புதலா?'),
    a: T(
      'No. Results are indicative estimates based on the bank rules we hold and the details you entered. The bank decides the final approval, amount and rate after its own checks, such as your documents and credit history. Waby Loan does not approve loans.',
      'නැත. ප්\u200dරතිඵල යනු අප සතු බැංකු නීති සහ ඔබ ඇතුළත් කළ විස්තර මත පදනම් වූ දර්ශක ඇස්තමේන්තු ය. අවසන් අනුමැතිය, මුදල සහ පොලී අනුපාතය තීරණය කරන්නේ ඔබේ ලේඛන සහ ණය ඉතිහාසය වැනි බැංකුවේම පරීක්ෂාවලින් පසුව බැංකුවයි. Waby Loan ණය අනුමත කරන්නේ නැත.',
      'இல்லை. முடிவுகள் எங்களிடம் உள்ள வங்கி விதிகள் மற்றும் நீங்கள் உள்ளிட்ட விவரங்களின் அடிப்படையிலான சுட்டிக்காட்டும் மதிப்பீடுகள் மட்டுமே. உங்கள் ஆவணங்கள், கடன் வரலாறு போன்ற வங்கியின் சொந்தச் சரிபார்ப்புகளுக்குப் பிறகு இறுதி ஒப்புதல், தொகை, வட்டி விகிதத்தை வங்கியே தீர்மானிக்கும். Waby Loan கடன்களை அங்கீகரிப்பதில்லை.'),
    uses: [],
    kw: {
      en: ['is this approved', 'am i approved', 'will i get the loan', 'will i be approved', 'guaranteed', 'approval', 'sure to get', 'definitely get'],
      rom: ['loan eka ewi da', 'approve wenawada', 'approve wei da', 'loan kedaikuma', 'kedaikkuma'],
      si: ['අනුමත වේද', 'ණය ලැබේද', 'අනුමැතිය'],
      ta: ['ஒப்புதல் கிடைக்குமா', 'கடன் கிடைக்குமா'],
    },
    actions: [],
  },
  {
    id: 'cannot-calculate', steps: [],
    q: T('Can you calculate my loan?', 'ඔබට මගේ ණය ගණනය කළ හැකිද?', 'என் கடனைக் கணக்கிட முடியுமா?'),
    a: T(
      'I explain how things work, but I do not calculate loan figures myself. Every amount, rate and EMI you see comes from Waby Loan\'s eligibility engine. To try a different amount, move the amount slider on Step 5, or change your details and the figures update from the engine.',
      'මම දේවල් ක්\u200dරියා කරන ආකාරය පැහැදිලි කරමි, නමුත් ණය අගයන් මා විසින්ම ගණනය නොකරමි. ඔබ දකින සෑම මුදලක්, පොලී අනුපාතයක් සහ EMI එකක්ම පැමිණෙන්නේ Waby Loan හි සුදුසුකම් එන්ජිමෙනි. වෙනත් මුදලක් උත්සාහ කිරීමට 5 වන පියවරේ මුදල් ස්ලයිඩරය චලනය කරන්න, නැතහොත් ඔබේ විස්තර වෙනස් කරන්න — අගයන් එන්ජිමෙන් යාවත්කාලීන වේ.',
      'விஷயங்கள் எப்படி இயங்குகின்றன என்பதை நான் விளக்குவேன், ஆனால் கடன் மதிப்புகளை நானே கணக்கிடமாட்டேன். நீங்கள் காணும் ஒவ்வொரு தொகை, வட்டி விகிதம், EMI அனைத்தும் Waby Loan-இன் தகுதி இயந்திரத்திலிருந்து வருகின்றன. வேறு தொகையை முயற்சிக்க, படி 5-இல் தொகை ஸ்லைடரை நகர்த்தவும், அல்லது உங்கள் விவரங்களை மாற்றவும் — மதிப்புகள் இயந்திரத்திலிருந்து புதுப்பிக்கப்படும்.'),
    uses: [],
    kw: { en: [], rom: [], si: [], ta: [] },   // never matched by words: it is the fallback for calculation requests
    actions: [],
  },
  {
    id: 'contact-human', steps: [],
    q: T('I want to talk to a person', 'මට පුද්ගලයෙකු සමඟ කතා කිරීමට අවශ්\u200dයයි', 'நான் ஒருவரிடம் பேச விரும்புகிறேன்'),
    a: T(
      'Of course. You can chat with the Waby Loan team on WhatsApp using the button below, or contact the bank directly from its card on Step 5.',
      'අනිවාර්යයෙන්ම. පහත බොත්තම භාවිතයෙන් WhatsApp හරහා Waby Loan කණ්ඩායම සමඟ කතා කළ හැක, නැතහොත් 5 වන පියවරේ බැංකුවේ කාඩ්පතෙන් බැංකුව සෘජුවම අමතන්න.',
      'நிச்சயமாக. கீழே உள்ள பொத்தானைப் பயன்படுத்தி WhatsApp வழியாக Waby Loan குழுவுடன் அரட்டையடிக்கலாம்; அல்லது படி 5-இல் வங்கியின் அட்டையிலிருந்து நேரடியாக வங்கியைத் தொடர்புகொள்ளலாம்.'),
    uses: [],
    kw: {
      en: ['talk to a person', 'talk to someone', 'human', 'real person', 'agent', 'call me', 'contact you', 'speak to someone', 'whatsapp'],
      rom: ['kenek ekka katha', 'minissu ekka', 'kathaa karanna ona', 'oruvarudan pesa', 'whatsapp eka'],
      si: ['පුද්ගලයෙකු සමඟ', 'කතා කිරීමට අවශ්\u200dය', 'වට්ස්ඇප්'],
      ta: ['ஒருவரிடம் பேச', 'மனிதர்', 'வாட்ஸ்அப்'],
    },
    actions: [{ actionType: 'open_whatsapp' }],
  },
];

const BY_ID = new Map(TOPICS.map((t) => [t.id, t]));

/** Suggested-question chips per step (2-3 each, in order). Every id must be a topic that applies to that step. */
const CHIPS_BY_STEP = {
  1: ['how-it-works', 'eligible-sectors', 'indicative'],
  2: ['age-limits', 'approved-employers', 'eligible-sectors'],
  3: ['why-fixed-locked', 'reupload-payslip', 'overtime-nonfixed'],
  4: ['capped-by-bank-limit', 'fixed-vs-variable', 'age-limits'],
  5: ['capped-by-bank-limit', 'fixed-vs-variable', 'guarantor'],
};

/** Every action type the assistant may ever return, and the payload each takes. Anything else is dropped by the guard. */
const ACTION_TYPES = {
  goto_step: { payload: ['step'] },          // step 1..5; the page only ever goes back to a step the applicant has already reached
  recalculate: { payload: ['amount'] },       // amount (optional) = a figure the APPLICANT typed; the page re-runs /eligibility/evaluate
  reupload_payslip: { payload: [] },          // opens Step 3 on the upload tab
  open_whatsapp: { payload: [] },             // the number comes from settings, never from the model
};

const normalise = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[\u200b-\u200d\ufeff]/g, '').replace(/[^\p{L}\p{N}\s%]/gu, ' ').replace(/\s+/g, ' ').trim();

function isLang(l) { return LANGS.includes(l); }
function topicById(id) { return BY_ID.get(id) || null; }
const appliesToStep = (t, step) => t.steps.length === 0 || t.steps.includes(step);

/** Fills {retirementAge} / {pensionMaxAge}; falls back to the same defaults the page uses (60 / 80). */
function fill(text, vars = {}) {
  const v = { retirementAge: 60, pensionMaxAge: 80, ...Object.fromEntries(Object.entries(vars).filter(([, x]) => Number.isFinite(Number(x)))) };
  return String(text).replace(/\{(retirementAge|pensionMaxAge)\}/g, (_, k) => String(v[k]));
}

/** The chips for a step with their answers, ready to send to the widget. */
function suggestionsFor(step, lang, vars) {
  const l = isLang(lang) ? lang : 'en';
  const ids = CHIPS_BY_STEP[step] || [];
  return ids.map((id) => {
    const t = BY_ID.get(id);
    return { id: t.id, label: t.q[l], answer: fill(t.a[l], vars), actions: t.actions.map((a) => ({ ...a })) };
  });
}

/** A topic's answer, in a language. */
function answerFor(id, lang, vars) {
  const t = BY_ID.get(id);
  if (!t) return null;
  const l = isLang(lang) ? lang : 'en';
  return { id: t.id, answer: fill(t.a[l], vars), actions: t.actions.map((a) => ({ ...a })) };
}

/**
 * Deterministic matcher for typed questions: returns { id, score } only when ONE topic clearly wins, otherwise null (-> model).
 * A question that contains an amount or asks for a calculation must never be answered from here; the caller checks that first.
 */
function matchTopic(message, step) {
  const text = ` ${normalise(message)} `;
  if (text.trim().length < 3) return null;
  const scored = [];
  for (const t of TOPICS) {
    if (!appliesToStep(t, step)) continue;
    let score = 0;
    for (const group of Object.values(t.kw)) {
      for (const phrase of group) {
        // A leading "*" marks a distinctive single word (worth two points on its own); everything else scores by its word count.
        const strong = phrase.startsWith('*');
        const p = normalise(strong ? phrase.slice(1) : phrase);
        if (!p) continue;
        // Sinhala and Tamil add endings to words (ඇපකරු -> ඇපකරුවෙකු), so for those a substring is a match; Latin words match whole or when long.
        const nonLatin = /[^\x00-\x7f]/.test(p);
        if (text.includes(` ${p} `) || ((p.length >= 6 || nonLatin) && text.includes(p))) score += strong ? 2 : Math.min(3, p.split(' ').length);
      }
    }
    if (score > 0) scored.push({ id: t.id, score });
  }
  scored.sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  const [best, second] = scored;
  if (best.score < 2) return null;
  if (second && best.score - second.score < 1) return null;
  return best;
}

/** What the model is given as its ONLY source of how-the-app-works facts for this step: English text of each applicable topic. */
function groundingFor(step, vars) {
  return TOPICS
    .filter((t) => t.id !== 'cannot-calculate' && appliesToStep(t, step))
    .map((t) => `[${t.id}] ${fill(t.a.en, vars)}`)
    .join('\n');
}

function glossaryFor(lang) {
  const l = isLang(lang) ? lang : 'en';
  return Object.entries(GLOSSARY[l]).map(([k, v]) => `${GLOSSARY.en[k]} = ${v}`).join('\n');
}

/** Reason codes the page sent (unknown ones are dropped), with their meaning, for the model. */
function describeReasonCodes(codes) {
  return (codes || []).filter((c) => Object.prototype.hasOwnProperty.call(REASON_CODES, c)).map((c) => `- ${c}: ${REASON_CODES[c]}`).join('\n');
}

module.exports = {
  KNOWLEDGE_VERSION, LANGS, STEPS, GLOSSARY, GLOSSARY_LOCALE_KEYS, REASON_CODES, TOPICS, CHIPS_BY_STEP, ACTION_TYPES,
  normalise, isLang, topicById, appliesToStep, fill, suggestionsFor, answerFor, matchTopic, groundingFor, glossaryFor, describeReasonCodes,
};
