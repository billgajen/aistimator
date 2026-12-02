# Estimates, approval and what your customer sees

## What does the Quotes page show?
<!-- id: estimates-quotes-list; page: /app/quotes -->

Quotes lists every request, sorted by whose turn it is. Each row shows the customer, the service, the total, a status and one next step.

The tabs across the top, each with a count:

- "Needs you": you have something to do. This means an estimate to check and approve, a customer's question to answer, a request that could not be priced, or a request saved without a price. The page opens here when anything is waiting.
- "Waiting for customer": the estimate is with the customer. Nothing for you to do.
- "Accepted": the customer accepted.
- "Closed": the customer declined, or the estimate expired.
- "Unfinished": people who started a request and did not finish.
- "All": everything, including requests still being priced.

To find one, type in the box "Search by customer name or email...".

On each row, the button under "Next step" does the one thing that row needs, such as "Check and approve". "More" opens the rest: "Open quote", "Send again", "Copy link", "Download PDF" and "Pricing trace". An item shows only when it can be used for that quote.

## What do the statuses on a quote mean?
<!-- id: estimates-statuses; page: /app/quotes -->

The status says whose turn it is. A short line under it adds the detail.

- "Working out the price": the request has arrived and is being priced. Nothing to do yet.
- "Needs your approval": the price is ready and waits for you to check and approve it. If the line under it says "No price yet", add the price first.
- "Saved, not priced yet": the request arrived after your plan limit was reached, so it has no price.
- "Customer asked a question": the customer sent a message from their estimate page and is waiting for your answer.
- "Could not be priced": no price could be worked out. No estimate was sent.
- "Waiting for customer": the estimate is with the customer. The line under it says more: "Sent today, not opened yet", "Opened yesterday", "Updated quote sent" or "Waiting for their answers".
- "Customer accepted": they accepted. Contact them to book the job.
- "Customer declined": they turned it down.
- "Expired": the customer's link ran out without an answer. A link lasts 30 days from when it was last sent.

A quote's own page shows the same status at the top, with a sentence under "Next step" saying what to do.

## What is the "Unfinished" tab?
<!-- id: estimates-unfinished; page: /app/quotes?filter=unfinished -->

"Unfinished" lists people who gave their contact details on your form but never sent the request. They are not quotes and have no price. A quick call or email often wins the job.

1. Open "Quotes" and press the "Unfinished" tab, or press "Unfinished requests" in the menu.
2. Each person shows their name, the service, how far they got and when they started. Someone you have not seen before has a "New" tag. A person who started the same service more than once within 24 hours is one entry, showing the furthest they got.
3. Press "Call" or "Email" to reach them. The button shows their number or address.
4. Press "Done" when you have dealt with them. They will not show here again.

The list covers the last 30 days. Someone who finishes their request the same day leaves the list by themselves, and their request shows as a quote. If someone starts again on a later day and finishes, press "Done" on the old entry.

## When does my customer get the estimate: straight away, or after I approve?
<!-- id: estimates-when-sent; page: /app/services -->

You choose, for each service. The choice is called "When a customer asks for an estimate" and has three options:

- "Show the estimate, then I confirm it": the customer sees the estimate straight away, marked as an estimate you will confirm. They can accept once you approve it. This is the choice a new service starts with.
- "Hold until I approve": the customer sees "Your estimate is being prepared" and no price until you approve it.
- "Send automatically": the estimate goes to the customer straight away and they can accept it. You do not review it first.

To change it:

1. Open "Services" and open the service.
2. On the first step, "Basic Info", pick an option under "When a customer asks for an estimate".
3. Go on to the last step, "Test & Publish", and press "Save Changes".

With the first two options, each new estimate shows in Quotes as "Needs your approval". Even with "Send automatically", an estimate waits for your approval when an automatic check finds something you should look at first.

## How do I approve an estimate and send it?
<!-- id: estimates-approve-send; page: /app/quotes/[quoteId] -->

Open the quote, check the price, and press "Approve & send". The customer is emailed their quote, and their page changes from an estimate to a quote they can accept.

1. Open "Quotes". On the "Needs you" tab, press "Check and approve" on the row.
2. Read "Next step" at the top. A line under it tells you what the customer sees right now.
3. Check the lines and the total under "Pricing".
4. Press "Approve & send". To change something first, press "Edit" instead.

The page then says "Sent to the customer". If the customer gave no email address, it says no email went out. Press "Copy link" and send them the link yourself.

You can also approve from the email you get when an estimate is waiting. Press "Approve & send" in the email, check the lines on the page that opens, and press "Approve & send" there.

## How do I change a price or a line before I send it?
<!-- id: estimates-edit; page: /app/quotes/[quoteId] -->

Press "Edit" on the quote's page. You can change any line, add or remove lines, and change the wording the customer reads.

1. Open the quote and press "Edit". The page changes to "Editing Quote".
2. Under "Pricing breakdown", change a line's name or amount. Press "Add line item" for a new line. To remove a line, press the cross on it, then "Yes". Drag a line by its handle to move it.
3. Change "Scope of work", "Assumptions", "Exclusions" or "Optional Extras" if you need to.
4. Press "Save & Send" to save and send it to the customer. Press "Save" to keep your changes without sending.

The total is worked out again from your lines. Tax is worked out again when you save.

If your lines add up to less than zero, the save is refused: "These lines add up to less than zero. A total cannot be below zero: change or remove a line, then save again."

If your lines come to less than your minimum charge, the total stays at the minimum and a note says so. Press "Remove" beside it to charge the lines only on this quote.

"Save & Send" on an estimate that was waiting for your approval also approves it. On one the customer already had, they are emailed an updated quote, and their page shows it as revised.

You cannot edit once the customer has accepted, while the price is still being worked out, or when a request could not be priced.

## How do I add a note to an estimate?
<!-- id: estimates-notes; page: /app/quotes/[quoteId] -->

There are two kinds of note. Both are in the editor.

1. Open the quote and press "Edit".
2. For a note the customer will read, type under "Notes". On their page it shows as "A note from" followed by your business name.
3. For a note only you see, type under "Business Notes (only visible to you)".
4. Press "Save", or "Save & Send" to send the estimate with the note.

"Pricing Notes" in the editor are also shown to the customer, under "Worth knowing".

## How do I send an estimate again, or get its link?
<!-- id: estimates-send-again; page: /app/quotes/[quoteId] -->

Use "Send again" to email it again, or "Copy link" to send it yourself.

- "Send again" emails the customer their estimate with a fresh link. It is offered on an estimate that is waiting for the customer, and on one that expired. The customer must have given an email address.
- "Copy link" copies the link to the customer's estimate page. Paste it in a text, an email or a chat. Use this for a customer who gave only a phone number. It shows once the estimate has been sent.

Both are at the top of the quote's page, and under "More" on its row in Quotes. Links the customer already has keep working after you send again or copy a new one.

The estimate your customer gets is a web page. No PDF is emailed. Once the estimate has been sent to them, the customer can save one with "Download PDF" on their page, and you can with "Download PDF" under "More" on the quote's row.

When an estimate has sat unopened for three days, "Send again" becomes the next step on its row. {{product}} also sends the customer one reminder email by itself, a few days after the estimate was sent, if they have not accepted or declined. An estimate you edited and sent again, or one with a question open, does not get a reminder.

## What is on a quote's page?
<!-- id: estimates-quote-page; page: /app/quotes/[quoteId] -->

A quote's page reads from top to bottom: what to do, what was understood, the price, then the rest.

- "Next step": one sentence saying whose turn it is, with the one button for it.
- "What {{product}} understood": what was read from the customer's photos and words, with the photos. It also lists what the customer was asked and what they answered. It shows only what there is to show. When a request came with no photos, it says "Priced from the customer's answers" there, and the customer's page says "Priced from your answers".
- "Pricing": the total, each line and its amount, the subtotal and tax. A small line under a price line can say where its quantity came from.
- The grade, marked "Only visible to you": a letter A, B or C and a sentence on how sure the price is. If a check held the estimate, a line starting "Held because:" says why.
- "Progress": the four steps "Received", "Approve and send", "Opened" and "Accepted", with dates.
- "Scope of work", "Assumptions", "Exclusions", "Notes", "Business notes" and "Customer".
- "Version History", once the quote has been edited.

If the customer asked for something else in their own words, a box "Customer also asked for" shows it and where it stands. Beside one of your own services that is not on the quote yet there is a button, "Add to this quote". The guide's entry "How do I add another service the customer asked for?" has the steps.

If {{product}} could not read the customer's photos, a note at the top says "Photos could not be read". The guide's entry "What does 'Photos could not be read' mean?" explains it.

At the very bottom, "Report a problem with this estimate" sends {{product}} a report about an estimate that looks wrong. It changes nothing on the estimate. The guide's page on reporting problems has the detail.

## How do I add another service the customer asked for?
<!-- id: estimates-add-also-asked; page: /app/quotes/[quoteId] -->

Open the quote. If the customer's own words asked for another of your services, the box "Customer also asked for" lists it with "Not added yet" and a button, "Add to this quote". It prices that service from your own price list and adds it to the same quote: one quote, one total, and it counts as one quote on your plan.

1. On "Quotes", open the quote.
2. In "Customer also asked for", press "Add to this quote" beside the service.
3. If that service needs an answer to be priced, the questions show there, filled in with anything the customer's note already said. Check them and press "Price it and add".
4. On a quote the customer has not been sent, the service is added at once and the quote waits for you as before. Approve it when you are ready.
5. On a quote the customer already has, you are asked first: adding the service emails them the updated quote with the new total. Press "Add and send the update", or "Cancel".

The box then shows "Added by you". To take it off again, or to change its lines, press "Edit" on the quote. A quote can carry up to two added services. The button is not shown once a quote has been accepted, and never for something that is not one of your services.

## Why is an estimate waiting with "This service has no prices set"?
<!-- id: estimates-held-not-priced; page: /app/quotes/[quoteId] -->

Because the request is for a service with no price line. The only figure it could give is a minimum charge or a base fee, whatever the customer asked for, so it is never sent by itself, whatever the service's setting. The customer sees "Your estimate is being prepared" and no price.

1. Open the quote. The line starting "Held because:" says "This service has no prices set, so no price was sent to the customer."
2. Price this request yourself in the quote, then approve it.
3. On "Services", press "Set prices" beside the service so the next request is priced.

A request is held the same way when every price of the service is an optional count and the customer gave none of them: "The customer did not say how many of anything they want". Ask the customer what they need, or price the request yourself, then approve.

## Why was an estimate held by the automatic check?
<!-- id: estimates-check-held; page: /app/quotes/[quoteId] -->

Every estimate is read by an automatic check before it goes anywhere. When the check finds a serious problem, the estimate waits for you, whatever the service's send setting is. The customer is not shown a price until you approve.

1. Open the quote. The line starting "Held because:" says "Our check of this estimate found a problem and changed nothing", followed by what it found.
2. Look under "Worth checking" in "What {{product}} understood". A serious finding may end with "The check suggests:" and what it expected instead. That is a suggestion only.
3. Edit the estimate if the finding is right, then approve it. If the finding is wrong, approve it as it is.

The check never changes a price. The price is always worked out from your own price list. Smaller findings do not hold an estimate: they are listed under "Worth checking" for you to read.

## Why was an estimate held because a size was not given?
<!-- id: estimates-size-not-given; page: /app/quotes/[quoteId] -->

One of the service's prices is worked out from a size that the customer's photos would show, such as an area or a length. The customer sent no photo and did not type the size, or the photos did not show it, so there was nothing to multiply the price by.

Usually {{product}} asks the customer for the size before it gives a price. When it could not ask, the estimate waits for you instead, and no price is sent. The line starting "Held because:" says which price line it was.

1. Ask the customer for the size, or measure it yourself.
2. Open the quote, press "Edit", and put the right quantity on that line.
3. Approve it.

To stop this happening for a service, open it under "Services", go to "Questions" and make the question about that size required, or set "Photos" to "Required" on "Scope & Photos".

A number that should come from a question, or from a sum of answers, is treated the same way when it never arrives, however small the price for each one is. The line then says the quantity "was not given, so it could only be priced as one." Put the right amount on that line and approve. To stop it, make that question required.

## Why was an estimate held because of a number the customer gave?
<!-- id: estimates-number-unusual; page: /app/quotes/[quoteId] -->

The customer gave a size or an amount well outside what is usual for that service. It may be a real job or a slip. Only you can tell, so the estimate waits for you and the customer sees no price until you approve.

The price is worked out from the customer's own number, unchanged. The line starting "Held because:" gives the number and the usual range, and says "That is outside the usual range for this service."

1. If the number is right, press "Approve & send".
2. If it is a slip, ask the customer, press "Edit", put the right amount on that line, then approve.

A size measured from photos that falls outside the usual range is brought back to the range, and the customer is asked to confirm it.

## Why was an estimate held with "We couldn't match the service"?
<!-- id: estimates-service-unmatched; page: /app/quotes/[quoteId] -->

The customer gave only a description, and it could not be checked in time against the service they chose. Nothing was guessed. The price is for the service they chose, and the estimate waits for you, whatever the service's send setting is.

1. Open the quote. The line starting "Held because:" says "We couldn't match the service", with the service's name.
2. Read what the customer wrote. If it is the right service, press "Approve & send".
3. If it is not, press "Edit", price what they need, then approve.

## Why was an estimate held because the credits came to more than the price?
<!-- id: estimates-credits-over-price; page: /app/quotes/[quoteId] -->

A line that takes money off, such as a credit or a discount, took off more than everything else on the estimate came to. A total is never below zero. It was set to zero, no price was sent, and the estimate waits for you.

1. Open the quote. "Held because:" says by how much the credits were over. Under "Pricing" your lines are as you set them, with one more line, "Credit not applied (more than the price)", so the lines still add up.
2. Press "Edit" and price this request yourself, then approve it.
3. On "Services", check the service's lines that take money off on "Pricing Setup".

With a minimum charge, the minimum is charged instead. "Calculate Preview" on "Test & Publish" shows the same zero total and extra line.

## What does "Photos could not be read" mean?
<!-- id: estimates-photos-unread; page: /app/quotes/[quoteId] -->

It means the customer sent photos and {{product}} could not read them: the reading failed, took too long, or came back unusable. The price was worked out without what the photos would have told it, so it may be wrong.

Such an estimate is never sent by itself, whatever the service's setting. It waits for you, and the customer sees "Your estimate is being prepared" and no price.

1. On "Quotes", open the quote. The note is at the top, and it is also in the "Review and approve" email.
2. Look at the customer's photos on the same page, and check each line against them.
3. Press "Edit" to change a line or a quantity if you need to.
4. Press "Approve & send" when the price is right.

## What does my customer see on their estimate page?
<!-- id: estimates-customer-page; page: /app/quotes/[quoteId] -->

They see one page with your business name, your logo if you added one, and the price in large figures. It says "Your estimate" until you have approved it and "Your quote" after. A quote also says it was reviewed and confirmed by your business. An estimate that waits for your approval says your business will review and confirm it. An estimate that was sent automatically stays "Your estimate" and says only that it is an estimate based on their photos and details. It does not say you will review it.

Under your business name the page says "Estimate prepared for" and the customer's name. Once you have approved it, that line reads "Quote prepared for".

At the top right is "Download PDF", once the estimate has been sent to the customer: after you approve it, or straight away on a service that sends estimates automatically. The PDF is made the first time the button is pressed, which takes a few seconds, and it is made again after you change the estimate, so it always shows the current price. An estimate that is waiting for your approval has no "Download PDF", whether or not the customer can already see its price.

Below the price:

- "Scope of work": what the job covers.
- "Price breakdown": each line, the subtotal, tax and the total.
- "Measurement & takeoff": what was measured or read for the estimate, when anything was.
- "Optional extras": extras with their prices, if the estimate has any.
- "Assumptions" and "Not included": what the price assumes and what it leaves out.
- "A note from" your business, if you wrote one.
- "Terms and conditions": your own terms, if you filled in "Default Terms & Conditions" on "Settings". Nothing shows when that box is empty.
- "Your photos": the photos they sent.

At the bottom they can:

- Accept, with the button "Accept this quote" or "Accept this estimate", which also shows the total.
- Press "Ask a question" to send you a message. The same box is for asking for a change.
- Decline, with a small link under the buttons.

On an estimate the customer can see that you have not approved, when a quantity is not certain, a low and a high price show on a scale under the total. The customer never sees the grade letter.

While an estimate waits for your approval, the customer cannot accept. With "Show the estimate, then I confirm it" they see the price and a line saying they can accept once you confirm. They can also ask a question. With "Hold until I approve" they see "Your estimate is being prepared" and no figure at all until you approve: no price, no low or high figure and no PDF. The same is true of an estimate that an automatic check held for you.

## What happens when a customer asks a question or asks for a change?
<!-- id: estimates-customer-question; page: /app/quotes/[quoteId] -->

The quote moves to "Needs you" with the status "Customer asked a question", and you are emailed. Their message is on the quote's page, in a box marked "Customer question".

1. Open the quote and read the message. It is also in the email you were sent, whose subject names the customer: "Derek asked a question about their quote".
2. To answer in writing with the estimate, press "Edit". The editor shows their question and an optional box, "Your answer to" with the customer's first name. Write your answer, make any change the estimate needs, and press "Save & Send". The customer's email and their estimate page both show your answer above the price, under your business name and "answer to your question", with the question they asked, and the question is marked answered.
3. Or answer them yourself. Under "Next step" there is an "Email" button and, when you have their number, a "Call" button, each with the customer's first name. Then press "Mark as answered".

Your answer is sent only with "Save & Send". A plain "Save" keeps your changes and sends nothing, and {{product}} never sends a reply on its own.

The quote then goes back to "Waiting for customer". The customer can still accept or decline while their question is open. They cannot send a second message until you have dealt with the first.

## What happens when a customer accepts?
<!-- id: estimates-customer-accepts; page: /app/quotes/[quoteId] -->

Before they accept, the customer is asked three things: when suits them, the address of the job and their best phone number. Then they press "Confirm and accept". Nothing is charged. {{product}} does not take payment from your customer.

On your side:

- You get an email saying the quote was accepted.
- The quote moves to the "Accepted" tab with the status "Customer accepted".
- The quote's page shows a box "The customer accepted. Here's what they told you", with "When suits them", "Job address" and "Phone".
- "Next step" tells you to contact them to book the job, with buttons to email or call.

The customer's page shows that it is accepted and that you will get in touch.

An accepted quote can no longer be edited.

If the customer declines instead, you get an email with their reason if they gave one, and the quote moves to "Closed" as "Customer declined".

You can stop customers accepting on the page. In Settings, under Branding, untick "Allow customers to accept quotes directly".

## Can I mark a job as won or lost, or record what I invoiced?
<!-- id: estimates-final-invoice; page: /app/quotes/[quoteId] -->

There is no button to mark a job won or lost. A quote is won when the customer accepts it on their page. One they decline, or that expires, moves to "Closed".

You can record what you finally charged:

1. Open the quote and scroll to "Final invoice". It shows on a quote that was sent, accepted, declined or expired. It is not shown while a customer's question is open, or on a quote you edited and sent again that the customer has not yet answered.
2. Type the amount under "Invoiced amount".
3. Add a "Note (optional)", for example why the job changed.
4. Press "Save". To correct it later, change the amount and press "Update".

If the amount is less than half the quote, or more than double it, you are asked "Is this the full amount you charged for the job?" before it is saved. Press "Yes, save it" if it is right, or "Change the amount" to correct it. This catches a deposit typed as the whole job, or a slipped digit.

The page then shows what you invoiced against the quote, and the difference as a percentage. Analytics uses these figures to show how close your estimates are.

## What is a "Test" estimate, and how do I make one?
<!-- id: estimates-test; page: /app/quotes -->

A test estimate is one you made yourself, to see what your customers see. It has a "Test" tag beside the name in Quotes and on its own page. It does not count toward your plan, and it is left out of "Analytics", of "Won through {{product}}" and of the counts on "Home".

You make one with "Try it yourself". The button is on the last step of setup, and on "Home" until your first real customer request arrives. The guide's entry "How do I see what a customer sees?" has the steps.

You can make 5 test estimates in 24 hours. After the fifth, the button says when you can make another.

A request you send from your ordinary quote link, without the "Test mode" line, is a real request and counts like any other. Only you can make a test: it needs you to be signed in to your dashboard.

## How do I delete a test estimate?
<!-- id: estimates-test-delete; page: /app/quotes/[quoteId] -->

Open the test estimate from Quotes and press "Delete this test". Only an estimate with the "Test" tag has this button. A real quote cannot be deleted.

1. Open "Quotes" and open the estimate with the "Test" tag.
2. Press "Delete this test".
3. Read the box that opens. It asks "Delete this test estimate?" and says what goes: the test request, its estimate, its photos and its page. The link you were given stops working.
4. Press "Delete the test". "Cancel" leaves everything as it was.

Deleting cannot be undone. A deleted test still counts as one of your 5 test estimates for the day.

## How was this price worked out?
<!-- id: estimates-how-priced; page: /app/quotes/[quoteId]/trace -->

Every price comes from your own price list. The "Pricing Trace" page shows the sums, step by step.

1. Open "Quotes".
2. On the quote's row, press "More", then "Pricing trace". It is offered once the estimate has been sent to the customer, and not on one that was declined or has expired.

The page shows:

- "Quote Summary": the customer, the service, the status and when it was created.
- "The quote as sent": every line on the quote today, each added service, the subtotal, tax and the total. A line you changed with "Edit" is marked "Changed by you" with what it was, and a line you added is marked "Added by you". A line you took off is listed under "Removed from the first price".
- "Calculation steps": each step in order, marked "Base Fee", "Work Step", "Add-on", "Multiplier" or "Tax". Each shows what was added, the sum behind it, the answers it used, and the running total. If your minimum charge was used, a line says so. On a quote you changed with "Edit" this part is headed "How the first price was worked out": it shows the price before your changes.
- "Summary": the totals for each kind of step, tax and the total. On a quote you edited this is the first price, marked "First price:". The quote's own total is the one under "The quote as sent" and at the top of the page.
- "Customer wording": shown only when words customers should not see were found in the estimate's wording, with what was rewritten or removed.
- "What {{product}} understood": each detail read from the photos, the form and the customer's words, one to a line. A line gives the detail, its value, where it came from, such as "Measured from the photos" or "From the form", and the note kept with it.

For a shorter view, the quote's own page shows each line under "Pricing" and what was read under "What {{product}} understood".

## What does "Could not be priced" mean, and can I try again?
<!-- id: estimates-failed; page: /app/quotes/[quoteId]; flags: app -->

It means no price could be worked out for that request, so no estimate was sent. You can try again, or quote this one yourself.

- The customer was told that you have their request and will be in touch. They were not shown an error.
- You get one email about it, with how to reach them.
- The request stays in "Needs you" with the status "Could not be priced". Its page may say "We couldn't price this one. Please check it." It means the same.

To try again:

1. Open the quote on the website.
2. Under "Next step", press "Try again". The price is worked out again from the same answers and photos, and the page updates when it is done.
3. If it works, the estimate carries on as any other does. If it still cannot be priced, the page says so again.

Trying again does not use another quote from your plan. The request was counted once, when it arrived. You can try one request up to five times. After the fifth, the button is gone and the page says to contact the customer and quote it yourself.

{{#soon app}}The phone app is {{soon}}. It will have the same "Try again" button.{{/soon}}
{{#live app}}The phone app has the same button: open the request in the app and press "Try again" at the bottom of the screen. The five tries are counted together, on the website and in the app.{{/live}}

To quote it yourself:

1. Open the quote. The box "What the customer sent" has their answers, and their photos are on the page.
2. Under "Next step", press the "Email" or "Call" button to reach them.
3. Give them a price yourself.

A request that could not be priced cannot be edited or approved.
