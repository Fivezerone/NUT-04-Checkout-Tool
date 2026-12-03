/**
 * NutriScore Kenya (NUT-04) — Research Survey Google Form Generator
 *
 * Instructions:
 * 1. Open https://script.google.com/
 * 2. Click "New Project"
 * 3. Replace all code with this script
 * 4. Click "Run" (approve permissions if prompted)
 * 5. Check the Execution Log: It will output your live Published Form URL and Edit URL!
 */

function createNutriScoreSurvey() {
  var form = FormApp.create('NutriScore Kenya — Grocery Shopping & Dietary Management Survey')
  form.setDescription(
    'This survey is conducted by student innovators from JKUAT / AMREF Health Africa investigating how consumers and patients with dietary restrictions (e.g. Hypertension, Diabetes, Kidney Health) choose packaged groceries in Kenya.\n\n' +
      '• Voluntary & Confidential: Your responses are completely anonymous and voluntary. We do not collect names, medical records, or personal contact information.\n' +
      '• Time to complete: ~5 minutes.\n' +
      '• In compliance with the Kenya Data Protection Act, 2019 (KDPA).',
  )
  form.setIsQuiz(false)
  form.setProgressBar(true)

  // SECTION 1: Primary Grocery Channels
  var q1 = form.addCheckboxItem()
  q1.setTitle(
    '1. Where do you do the majority of your household packaged grocery shopping? (Select up to 2)',
  )
  q1.setChoices([
    q1.createChoice('Physical supermarket chain (e.g. Naivas, QuickMart, Carrefour, Chandarana)'),
    q1.createChoice('Local neighborhood mini-mart / Duka'),
    q1.createChoice(
      'Supermarket e-commerce website / mobile delivery app (e.g. Carrefour App, Glovo, Jumia Food)',
    ),
    q1.createChoice('Wholesale market / open-air market'),
  ])
  q1.showOtherOption(true)
  q1.setRequired(true)

  // SECTION 2: Clinical Screening & Dietary Restrictions
  var page2 = form.addPageBreakItem().setTitle('Section 2: Health & Dietary Context')

  var q2 = form.addMultipleChoiceItem()
  q2.setTitle(
    '2. Are you, or someone you regularly purchase groceries for, currently managing any health condition that requires dietary restrictions?',
  )
  var choiceSelf = q2.createChoice('Yes, I am managing a condition myself')
  var choiceCaregiver = q2.createChoice(
    'Yes, I am a family caregiver shopping for someone managing a condition',
  )
  var choiceWellness = q2.createChoice(
    'No, but I actively monitor nutrition for general wellness / fitness / family health',
  )
  var choiceNone = q2.createChoice('No, I do not actively track nutritional content')
  q2.setChoices([choiceSelf, choiceCaregiver, choiceWellness, choiceNone])
  q2.setRequired(true)

  var q3 = form.addCheckboxItem()
  q3.setTitle(
    '3. If you selected yes above, which dietary restrictions do you or your household member actively manage?',
  )
  q3.setChoices([
    q3.createChoice('Sodium / salt restriction (e.g., for Hypertension / Blood Pressure)'),
    q3.createChoice('Sugar / carbohydrate limits (e.g., for Diabetes / Blood Sugar control)'),
    q3.createChoice('Potassium or Phosphorus limits (e.g., for Chronic Kidney Disease)'),
    q3.createChoice('Low cholesterol / saturated fat limits (e.g., for Heart Disease)'),
    q3.createChoice('Specific food allergies / gluten intolerance'),
  ])
  q3.showOtherOption(true)

  // SECTION 3: Label Reading Reality & Friction
  var page3 = form.addPageBreakItem().setTitle('Section 3: Nutrition Labels on Supermarket Shelves')

  var q4 = form.addMultipleChoiceItem()
  q4.setTitle(
    '4. When purchasing a packaged food product for the first time, how often do you read the Nutrition Facts table on the back/side of the package?',
  )
  q4.setChoices([
    q4.createChoice('Always (100% of the time)'),
    q4.createChoice('Often (About 75% of the time)'),
    q4.createChoice('Sometimes (About 50% of the time)'),
    q4.createChoice('Rarely (About 25% of the time)'),
    q4.createChoice('Never (0% of the time)'),
  ])
  q4.setRequired(true)

  var grid5 = form.addGridItem()
  grid5.setTitle('5. To what extent do you agree or disagree with the following statements?')
  grid5.setRows([
    'Nutrition labels on Kenyan supermarket packages are easy to understand quickly while shopping.',
    'I know the exact daily limit of sodium (salt) or sugar recommended for my health.',
    'I have bought a packaged food item that I later realized was unhealthy or unsuitable for my dietary needs.',
    'I find it stressful or time-consuming to calculate serving sizes on nutrition labels.',
  ])
  grid5.setColumns(['Strongly Disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly Agree'])
  grid5.setRequired(true)

  // SECTION 4: Solution Testing (Mobile App & Barcode Scanning)
  var page4 = form
    .addPageBreakItem()
    .setTitle('Section 4: Concept Testing — Mobile App vs. Desktop')

  var q6 = form.addScaleItem()
  q6.setTitle(
    '6. Imagine a free smartphone app that allows you to scan the barcode of any packaged food item in a supermarket aisle and instantly shows a color-coded grade (from Green A to Red E) based on its nutritional quality. How likely would you be to use this in a supermarket aisle?',
  )
  q6.setBounds(1, 5)
  q6.setLabels('Extremely Unlikely', 'Extremely Likely')
  q6.setRequired(true)

  var q7 = form.addMultipleChoiceItem()
  q7.setTitle(
    '7. What is the single biggest challenge that might stop you from using a barcode scanning app while shopping inside a supermarket?',
  )
  q7.setChoices([
    q7.createChoice('Slow internet / poor cellular network inside supermarket buildings'),
    q7.createChoice('It takes too much time / slows down my shopping trip'),
    q7.createChoice('Feeling uncomfortable or self-conscious holding my phone up in store aisles'),
    q7.createChoice('Battery drain / storage space on my phone'),
    q7.createChoice('Concern that the app will not recognize local Kenyan brands'),
  ])
  q7.showOtherOption(true)
  q7.setRequired(true)

  var q8 = form.addMultipleChoiceItem()
  q8.setTitle(
    '8. If an app alerted you that a product you scanned was high in salt or sugar and showed an alternative brand on the same shelf with a healthier grade, what would you most likely do?',
  )
  q8.setChoices([
    q8.createChoice('Put the item back and look for the recommended alternative'),
    q8.createChoice('Compare both items myself before deciding'),
    q8.createChoice('Ignore the suggestion and buy my original item anyway'),
    q8.createChoice('It depends entirely on the price difference between the two items'),
  ])
  q8.showOtherOption(true)
  q8.setRequired(true)

  // SECTION 5: Clinical Profile & Online Shopping
  var page5 = form.addPageBreakItem().setTitle('Section 5: Clinical Tokens & Feedback')

  var q9 = form.addMultipleChoiceItem()
  q9.setTitle(
    "9. If your healthcare provider (doctor or clinical dietitian) could give you a private digital profile that personalizes the app's alerts to your clinical limits without storing your medical records, how comfortable would you be using it?",
  )
  q9.setChoices([
    q9.createChoice('Completely comfortable'),
    q9.createChoice('Somewhat comfortable'),
    q9.createChoice('Neutral'),
    q9.createChoice('Somewhat uncomfortable'),
    q9.createChoice('Completely uncomfortable / Not applicable'),
  ])
  q9.setRequired(true)

  var q10 = form.addMultipleChoiceItem()
  q10.setTitle(
    '10. How often do you buy groceries on a computer or laptop (using a web browser) compared to in physical stores?',
  )
  q10.setChoices([
    q10.createChoice('Exclusively in physical stores (never online)'),
    q10.createChoice('Mostly in physical stores, rarely online'),
    q10.createChoice('About equal mix of physical stores and online'),
    q10.createChoice('Mostly online, rarely in physical stores'),
    q10.createChoice('Exclusively online'),
  ])
  q10.setRequired(true)

  var q11 = form.addParagraphTextItem()
  q11.setTitle(
    '11. What is one packaged food product in Kenya that you find most difficult to evaluate for healthiness? Why?',
  )
  q11.setRequired(false)

  var q12 = form.addParagraphTextItem()
  q12.setTitle(
    '12. What feature would make a nutritional shopping tool most valuable to you and your family?',
  )
  q12.setRequired(false)

  // Optional Interview Opt-in
  var optIn = form.addParagraphTextItem()
  optIn.setTitle(
    'Optional: Would you be open to a 20-minute follow-up phone or Google Meet interview to test our mobile prototype? If yes, please leave your preferred contact (Phone number or Email):',
  )
  optIn.setRequired(false)

  Logger.log('=== FORM CREATED SUCCESSFULLY ===')
  Logger.log('Public Published URL: ' + form.getPublishedUrl())
  Logger.log('Edit URL: ' + form.getEditUrl())
}
