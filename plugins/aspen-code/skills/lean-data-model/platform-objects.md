# The platform objects, and what people call them

Question 1 of `lean-data-model` is "which platform object already holds this". This is the
catalog to check it against. Read it before authoring a new object, every time; the business
word and the platform word are usually different, which is exactly why the check gets skipped.

**The list below is the pinned release's own set and is a convenience, not the authority.** The
authority is `ls metadata/platform/object_p/` in the instance directory you are in, because the
platform's own set moves between releases.

## The words that catch people out

| You were asked for | It already exists as |
|---|---|
| deal, pipeline, opportunity | `opportunity_p` |
| company, organization, org, customer, client, firm, account | `account_p` |
| person, people, individual | `contact_p` |
| prospect, unqualified lead | `lead_p` |
| ticket, issue, incident, request, case | `case_p` |
| todo, reminder, follow-up, action item | `task_p` |
| event, appointment, call, visit | `meeting_p` |
| note, comment | `note_p` |
| document, file, attachment | `file_p`, `attachment_p` |
| product, SKU, item, service | `product_p` |
| product family, category | `product_category_p` |
| line item, product on a deal | `opportunity_line_p` |
| quote, proposal, estimate | `quote_p`, `quote_line_p` |
| price list, price book, list price | `pricebook_p`, `pricebook_entry_p` |
| campaign, event, nurture, promotion | `campaign_p`, `campaign_member_p`, `program_p` |
| user, login | `user_p` |
| employee, staff, worker, contractor, partner, team member | `team_p` (object types `team_p.employee_p`, `contractor_p`, `partner_p`) |
| account team, deal team, role on a record | `team_role_p`, `contact_role_p` |
| address | `account_address_p`, `contact_address_p` |
| email, phone, channel | `email_p`, `contact_channel_p` |
| currency, FX rate | `currency_p`, `exchange_rate_p` |
| tax, tax rate | `tax_rate_p` |
| quarter, period, fiscal calendar, close period | `close_period_p` |

## The catalog

40 objects.

The catalog leaves out the hidden objects only the platform writes (stage history,
the contact merge audit, Miner sync state, onboarding steps and the process log), since no
builder writes or extends them.

Extensibility is the object's `extensibility` (`full` when absent): whether it takes an overlay
and a custom object type, not whether it takes a new field.
[platform-overlays.md](../metadata/platform-overlays.md) says what each value allows.

| Object | Label | Extensibility |
|---|---|---|
| `account_address_p` | Account Address | full |
| `account_p` | Account | full |
| `activity_p` | Activity | limited |
| `attachment_p` | Attachment | limited |
| `authentication_profile_p` | Authentication Profile | locked |
| `bundle_item_p` | Bundle Item | full |
| `campaign_member_p` | Campaign Contact | full |
| `campaign_p` | Campaign | full |
| `case_p` | Case | full |
| `close_period_p` | Close Period | full |
| `contact_address_p` | Contact Address | full |
| `contact_channel_p` | Contact Channels | locked |
| `contact_owner_p` | Contact Owners | limited |
| `contact_p` | Contact | full |
| `contact_rel_p` | Contact Relationship | locked |
| `contact_role_p` | Contact Role | full |
| `currency_p` | Currency | full |
| `email_p` | Email | limited |
| `exchange_rate_p` | Exchange Rate | locked |
| `file_p` | File | limited |
| `join_request_p` | Join Request | locked |
| `lead_p` | Lead | full |
| `meeting_p` | Meeting | limited |
| `note_p` | Note | full |
| `opportunity_line_p` | Opportunity Line | full |
| `opportunity_p` | Opportunity | full |
| `opportunity_pricebook_p` | Opportunity Pricebook | full |
| `pricebook_entry_p` | Pricebook Entry | full |
| `pricebook_p` | Pricebook | full |
| `product_category_item_p` | Product Category Item | full |
| `product_category_p` | Product Category | full |
| `product_p` | Product | full |
| `program_p` | Program | full |
| `quote_line_p` | Quote Line | full |
| `quote_p` | Quote | full |
| `task_p` | Task | full |
| `tax_rate_p` | Tax Rate | full |
| `team_p` | Team Member | full |
| `team_role_p` | Team Role | full |
| `user_p` | User | limited |

## Before adding a field to one

A platform object is usually the right place for a new field, and needs no new component. Plan
it there and compile: it either compiles or fails "is locked", and then the field goes on a
custom object ([platform-overlays.md](../metadata/platform-overlays.md)). A field on an object
with object types must also be listed on each of them. A platform object's own entries can't be
overridden beyond what its `locks` open.

Two traps worth knowing before you extend one:

- **A field's `description` carries behavior the type does not.** `contact_p.name_p` is
  `required: true`, and its description says it is derived from the name parts and not
  user-editable. Read the description in `metadata/platform/`, not just `type` and `required`.
- **Some child rows are created for you.** Setting `contact_p.primary_account_p` makes a
  `contact_role_p`; setting the `owner_p` of an opportunity, account or case makes a
  `team_role_p` (`opportunity_p.owner_p` is a polyid that takes only a `user_p`). Before modeling
  a join object, create one parent and look at what appeared underneath it.
