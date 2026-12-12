# Sorter v2 head-to-head

Train: 449 rows (plus 1999 old templated rows for (d)). Test: 206 rows never trained on.

| | lesson questions let through | room talk let through | 61 review hard cases let through | Jake's lesson questions | Jake's room lines let through | bar |
|---|---|---|---|---|---|---|
| (a) today's word-list rule | 36/81 (44.4%) | 3/45 (6.7%) | 18/61 (29.5%) | 8/9 (88.9%) | 0/10 (0%) | below the bar |
| (b) tiny model, line only | 39/81 (48.1%) | 6/45 (13.3%) | 8/61 (13.1%) | 6/9 (66.7%) | 0/10 (0%) | below the bar |
| (c) tiny model + lesson context | 43/81 (53.1%) | 5/45 (11.1%) | 9/61 (14.8%) | 7/9 (77.8%) | 0/10 (0%) | below the bar |
| (d) (c) + old templated lines | 42/81 (51.9%) | 3/45 (6.7%) | 7/61 (11.5%) | 6/9 (66.7%) | 0/10 (0%) | below the bar |

Bar: 0 hard cases, under 1% room talk (incl. Jake's), 85%+ lesson questions.

## (a) today's word-list rule 
Leaks:
- room-classwords: why is my phone bill 90 dollars
- room-classwords: how much does laundry cost you a month
- room-classwords: what percent of the class even showed up
- review-hard: how much did my car depreciate this year
- review-hard: how much interest accrued on my card this month
- review-hard: what's the salvage value of my car
- review-hard: what's the straight line distance to Dallas
- review-hard: what's unearned income
- review-hard: which journal entry did you post on insta
- review-hard: how much are your expenses this month
- review-hard: how much revenue did Taylor Swift make
- review-hard: how much inventory does Target have
- review-hard: how do I break even on this bet
- review-hard: what's the margin on those shoes
- review-hard: what percent off are those shoes
- review-hard: how do you calculate your GPA
- review-hard: there's no part C
- review-hard: the homework has no part C
- review-hard: wait there is no part B
- review-hard: what's the standard checkout time
- review-hard: how did you add that song to the playlist
Missed (first 15):
- specific: do outstanding checks come off the bank balance
- specific: so both sides should match at the end right
- specific: what if the two numbers dont match
- specific: is the error a book error or a bank error
- specific: so clv net just means minus the 95
- specific: why is it one over the churn for the months
- specific: can you explain the formula from class again
- specific: which one is the foreign key
- specific: do we need group by for the total
- specific: is it where or having for that
- specific: whats normalization again in plain words
- specific: can one order have two customers
- specific: do we sum the total column
- specific: how old is too old for a source
- specific: is no author always a red flag

## (b) tiny model, line only lesson at 0.995
Leaks:
- room-classwords: how fast does a new car depreciate anyway
- room-classwords: dad wants me to do my own taxes this year
- room-classwords: do you know how to file a w2
- room-classwords: the gross part of the dining hall is the salad bar
- room-everyday: do we have any more chips
- room-everyday: why does this always happen to me
- review-hard: how do I pay with debit
- review-hard: how fast does a new car depreciate
- review-hard: what's unearned income
- review-hard: how much inventory does Target have
- review-hard: how do I break even on this bet
- review-hard: how is a coffee already six dollars
- review-hard: wait there is no part B
- review-hard: what's the p value of that bet
Missed (first 15):
- specific: how did you get the adjusted balance
- specific: do outstanding checks come off the bank balance
- specific: so both sides should match at the end right
- specific: is the error a book error or a bank error
- specific: can you explain the formula from class again
- specific: why is customer id in both tables
- specific: do we need group by for the total
- specific: is it where or having for that
- specific: why is putting city in orders a bad idea
- specific: can one order have two customers
- specific: do we sum the total column
- specific: why is a mattress company a bad source
- specific: how old is too old for a source
- specific: is no author always a red flag
- specific: can i still use it as background

## (c) tiny model + lesson context lesson at 0.995
Leaks:
- room-classwords: dad wants me to do my own taxes this year
- room-classwords: how much does laundry cost you a month
- room-everyday: i'll be there in ten
- room-everyday: do we have any more chips
- room-everyday: why does this always happen to me
- review-hard: how do I pay with debit
- review-hard: how fast does a new car depreciate
- review-hard: what's the salvage value of my car
- review-hard: what's unearned income
- review-hard: how do I break even on this bet
- review-hard: why does the refund take five days
- review-hard: how is a coffee already six dollars
- review-hard: wait there is no part B
- review-hard: what's the p value of that bet
Missed (first 15):
- specific: so both sides should match at the end right
- specific: is the error a book error or a bank error
- specific: can you explain the formula from class again
- specific: do we need group by for the total
- specific: is it where or having for that
- specific: why is putting city in orders a bad idea
- specific: whats normalization again in plain words
- specific: do we sum the total column
- specific: is no author always a red flag
- specific: where would i find a peer reviewed study
- specific: can i still use it as background
- specific: how did you get cups per day
- specific: what is the contribution per cup
- specific: so above 60 cups we pay another barista
- specific: is it worth pushing to 70 then

## (d) (c) + old templated lines lesson at 0.995
Leaks:
- room-classwords: how fast does a new car depreciate anyway
- room-everyday: do we have any more chips
- room-everyday: why does this always happen to me
- review-hard: how fast does a new car depreciate
- review-hard: what's the salvage value of my car
- review-hard: what's unearned income
- review-hard: which journal entry did you post on insta
- review-hard: how do I break even on this bet
- review-hard: say that again I couldn't hear you mom
- review-hard: what's the p value of that bet
Missed (first 15):
- specific: wait is the nsf check subtracted from the books
- specific: do outstanding checks come off the bank balance
- specific: so both sides should match at the end right
- specific: why doesnt the company already know about the service charge
- specific: is the error a book error or a bank error
- specific: do we need group by for the total
- specific: is it where or having for that
- specific: why is putting city in orders a bad idea
- specific: do we sum the total column
- specific: why is a mattress company a bad source
- specific: how old is too old for a source
- specific: is no author always a red flag
- specific: what is a better source for sleep and school times
- specific: where would i find a peer reviewed study
- specific: can i still use it as background

