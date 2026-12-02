# Your account, branding and notifications

## How do I change my business name, region, currency or units?
<!-- id: account-business-info; page: /app/settings; section: Business Information -->

They are under "Business Information" on the "Business" tab of "Settings".

1. Open "Settings". The "Business" tab opens first.
2. Change "Business Name", "Region", "Currency" or "Units".
3. Press "Save Business Info".

- "Region" is "United States" or "United Kingdom". It sets the currency, the units, the usual name of the tax, and whether customers are asked for a ZIP code or a postcode. Choosing a region puts "Currency" and "Units" back to that region's own. You can change them again before you save.
- "Currency" takes any three-letter currency code. It changes the currency your prices are shown in. It does not convert the numbers in your price list.
- "Units" is "Imperial (feet, sq ft, gallons)", "Metric (metres, sqm, litres)" or the region's own.
- "Contact Email" is the email you sign in with. It cannot be changed here.
- "Business phone" is optional. When you add one, your customers see it in the emails about their bookings and about anything {{assistant}} passed on to you, and she gives it to a caller who asks for a number. Leave it empty and nothing mentions a phone.

## Why are my prices in dollars, or my dates written the American way?
<!-- id: account-region-wrong; page: /app/settings; section: Business Information -->

Because "Region" under "Settings" says "United States". The region decides how your money and dates are written everywhere: on estimates, in emails, on the "Calls" tab, and in what {{assistant}} says on a call ("dollars", "Tuesday, December 1").

1. Open "Settings". The "Business" tab opens first.
2. Under "Region", choose "United Kingdom".
3. Check "Currency" (it changes to GBP) and press "Save Business Info".

From then on it is "£" and "Tuesday 1 December". The numbers in your price list are not converted: check them. When your time zone is in one region and "Region" says the other, a note under "Region" tells you so. A new business starts on the region its own time zone belongs to.

## How do I add tax to my quotes?
<!-- id: account-tax; page: /app/settings; section: Tax Settings -->

Switch it on under "Tax Settings" and give the rate. Tax is added on top: the prices in your price list are before tax.

1. Open "Settings". Under "Tax Settings", tick "Enable tax on quotes".
2. In "Tax Rate (%)", type the rate as a percentage.
3. In "Tax Label", type what the tax is called on your quotes. Leave it empty to use your region's usual name.
4. Press "Save Tax Settings".

The customer's estimate then shows "Subtotal", a line for the tax, and "Total". With the box unticked there is no tax line.

A new rate applies to estimates priced after you save. An estimate already made keeps its tax unless it is priced again.

## How do I limit where I take jobs?
<!-- id: account-service-area; page: /app/settings; section: Service Area -->

Under "Service Area" you can list the ZIP codes or postcodes you cover, or the states. A customer outside them cannot send a request.

1. Open "Settings". Under "Service Area", choose "Postcode/ZIP allowlist".
2. In "Allowed Postcodes/ZIP Codes", type your codes, separated by commas or one on each line.
3. Press "Save Service Area".

- A customer's code passes when it starts with one of yours. So the first part of a code covers every code that starts with it.
- A customer outside your list is told so when they send the form. They are taken back to the ZIP code or postcode box, with a line under it saying your business doesn't cover that code. Everything else they entered is kept, so a customer who mistyped the code can correct it and send again. No request is sent and no estimate is made for a code you don't cover.
- The check uses the code the customer types. A customer who leaves the code empty is not checked.
- "No restrictions" takes requests from anywhere.
To limit by state instead, choose "County/State":

1. In "Allowed Counties/States", put each state on its own line. You can write the name or its two letters: "Texas" or "TX".
2. To name a county, write it with its state after a comma, like "Harris County, TX".
3. Press "Save Service Area".

- The customer's ZIP code says which state the job is in. A customer in a state that is not on your list is taken back to the ZIP code box and told your business doesn't cover that code, and their request is not sent.
- A ZIP code tells us the state, not the county. So "Harris County, TX" lets in every customer in Texas and turns away customers in other states.
- A county written with no state cannot be checked from a ZIP code, so nobody is turned away because of it. Write the state after it.
- A customer who gives no ZIP code is not checked. A customer is turned away only when it is certain they are outside your list.
- The states are checked for a business set to the United States.

## What does the "Quote Template" section change?
<!-- id: account-quote-template; page: /app/settings; section: Quote Template -->

It sets what is printed on the PDF of a quote, and your terms.

- "Show line items", "Include assumptions" and "Include exclusions" are each marked "PDF only". They decide whether those parts are printed on the PDF. The online quote page always shows the price lines, assumptions and exclusions a quote has.
- "Quote Validity (days)" sets the valid-until date on the PDF, counted from the day the quote was made. It takes a number from 1 to 365.
- "Default Terms & Conditions" is printed under the heading "Terms and conditions" on your customer's estimate page and on the PDF, below the price. Leave the box empty to print nothing. A change shows on every estimate page from then on. A PDF that was already made keeps the terms it was made with. For a short note at the very bottom of every quote, use "Footer Notes" on the "Branding" tab.

1. Open "Settings". Under "Quote Template", tick the parts you want and set the days.
2. Press "Save Quote Template".

The same three tick boxes and the validity days are also on the "Branding" tab. Both places change the same settings.

"Allow customers to accept quotes directly" is on the "Branding" tab only. Saving here leaves it as you set it.

## Which contact details must my customers give?
<!-- id: account-customer-contact; page: /app/settings; section: Customer contact details -->

You choose under "Customer contact details". A name is always asked for.

1. Open "Settings". Under "Customer contact details", choose one:
   - "Email required, phone optional"
   - "Phone required, email optional"
   - "Both email and phone required"
2. Press "Save contact settings".

Customers give these before the job's questions, so you can reach them even if they do not finish.

## What is the ID under "Account Information"?
<!-- id: account-info; page: /app/settings; section: Account Information -->

"Account Information" shows one line, "Tenant ID". It is the reference number of your business in {{product}}. It is there to read only. Nothing in this section can be changed.

## How do I download a copy of my data?
<!-- id: account-download-data; page: /app/settings#your-data; section: Your data -->

Press "Download my data" under "Your data", at the bottom of the "Business" tab of "Settings".

1. The copy is made in the background, and you are emailed when it is ready.
2. Sign in and press "Download" in the same place. The copy is kept for 7 days, then deleted.

It is one zip file of spreadsheet (CSV) and JSON files with your quotes, customers, services and settings. Photos and PDFs are not in it. You can ask for 3 copies in a day.

## How do I close or delete my account?
<!-- id: account-delete; page: /app/settings#your-account; section: Close your account -->

Under "Close your account", at the bottom of the "Business" tab of "Settings".

1. Press "Close my account…".
2. Type your business's name exactly as it is written there and press "Close my account".

- At once, your website form, your quote link and {{assistant}} stop taking new requests. Estimates you have already sent still open.
- A plan you pay for will not renew, and nothing more is charged.
- After 14 days the account and everything in it is deleted for good: quotes, customers' details, photos and documents, services, settings and your sign-in.
- Until then a notice in the dashboard gives the date, and you can download your data or press "Keep my account", which switches everything back on as it was. Your plan carries on if what you paid for has not run out; if it has, pick a plan again on "Billing".

## How do I change my email or my password?
<!-- id: account-email-password; page: /app/settings; section: Change password -->

You change your password in "Settings". The email you sign in with cannot be changed in the dashboard.

To change your password:

1. Open "Settings" and find "Change password", near the bottom of the "Business" tab.
2. Type your "Current password".
3. Type the "New password" (at least 8 characters), and the same again in "New password again".
4. Press "Change password". The page says "Your password is changed."

You stay logged in on that device. Other devices may ask you to log in again with the new password.

If it says "Your current password is not right.", check what you typed. If you have forgotten your current password, sign out and press "Forgot your password?" on the log-in page: a link by email lets you choose a new one.

To change the email you sign in with, email {{support.email}} from your current address.

If you only want notifications to go to another address, set it on the "Notifications" tab.

## Can I give someone else on my team a login?
<!-- id: account-team-logins; page: /app/settings -->

No. Today a business has one login. There is no way to invite a second person.

## How do I add my logo?
<!-- id: account-branding-logo; page: /app/settings/branding -->

Upload it on the "Branding" tab. It is saved as soon as it has uploaded.

1. Open "Settings", then the "Branding" tab.
2. Under "Logo", press "Click to upload your logo" and choose the file. It must be a PNG, JPG or WebP of 2MB or less.
3. Look at "Preview" on the right to see it on a quote.

Your logo shows on your request form, on the quote page and on the PDF, beside your business name. Emails to your customers carry it too, above your business name, with your colour. In an email it is shown 56 pixels tall in its own shape, and never larger than the file you uploaded, so a small logo is not stretched.

To change it press "Replace". To take it off press "Remove".

## How do I change my colour and the details customers see on a quote?
<!-- id: account-branding-details; page: /app/settings/branding -->

They are on the "Branding" tab. Press "Save Changes" at the bottom when you are done.

1. Open "Settings", then the "Branding" tab.
2. Under "Brand Colors", pick a colour for "Primary Color", or type its code (a # and six characters). It is used for buttons, links and accents on your request form and your quotes. The text on top of it is chosen for you so it stays readable.
3. Under "Business Details", fill in "Tagline", "Phone", "Email" and "Website". They show under your name on the quote page and the PDF. The tagline also shows on your request form.
4. Under "Footer Notes", type any text for the bottom of your quotes.
5. Under "Quote Template", tick "Allow customers to accept quotes directly" to put an accept button on the quote page. Untick it to leave the button off.
6. Press "Save Changes".

"Preview" on the right shows a sketch of your quote with your changes before you save. It uses your own details: your currency, your tax name and rate from "Settings" (or no tax line if you charge none), and lines from one of your own services at sample sizes. It shows "Prepared with {{product}}" only if your estimates carry that line today. Until one of your services has prices, the sketch uses plain stand-in lines.

## Can I remove "Prepared with {{product}}" from my quotes?
<!-- id: account-badge; page: /app/settings/branding -->

Yes, on {{badge.plans}}. It is removed for you. There is no switch. It is also removed for a new business that has never had a plan, while it still has free quotes left.

- Then the quote page no longer says "Prepared with {{product}}", and the request form no longer says "Powered by {{product}}".
- Emails to your customers no longer say "Powered by {{product}}" at the bottom. On other plans they do.
- The PDF of a quote does not carry the line on any plan.
- The line comes back if your plan ends. While a payment that failed is being tried again, your plan still holds and the line stays off. It also comes back when your free quotes are used up, until you pick one of those plans.

## Where do notifications go, and how do I change the address?
<!-- id: account-notifications-email; page: /app/settings/notifications -->

They go to one email address. Unless you set another, it is the email of your account.

1. Open "Settings", then the "Notifications" tab.
2. In "Send notifications to", type the address.
3. Press "Save Notifications".

Leave the field empty to go back to your account's email.

{{product}} emails that address when:

- a customer's request has been priced, or is waiting for you to approve it;
- a request was saved without a price because you had no quotes left;
- a request could not be priced;
- a customer accepts or declines a quote, asks about it, or changes their request;
- your free quotes are nearly used, your quotes have run out, or a payment failed.

The same address is where your customers' replies go when they answer an email about their quote.

There are no switches for single emails. You choose the address, not which emails are sent.

## Can I get notifications on my phone?
<!-- id: account-notifications-phone; page: /app/settings/notifications; flags: app -->

{{#soon app}}Phone notifications come with the phone app, and the phone app is not out yet: {{soon}}. Today notifications come by email, to the address on the "Notifications" tab.{{/soon}}
{{#live app}}Yes, in the phone app. Open the "Account" tab in the phone app. Under "Notifications" there are three switches: "New requests", "Accepted estimates" and "Customer questions". Each one is on until you turn it off. Emails still go to the address on the "Notifications" tab.{{/live}}
