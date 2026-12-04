// Living world 0.4.0: the company scale and the leader role. Data only: every number, row and line
// here is user-editable and nothing is softened. core/sim-company.js runs the company block and
// core/sim-approval.js plus core/sim-lead.js run the leader.
//
// Effects use the paths of WORLD_EVENTS (data/simrules.js) plus:
//   company.<key>  cash | revenue | burn | valuation: a number is a percent change;
//                  morale | reputation | product: a number adds points (0..100)
//   lead.approval  points added to the leader's approval rating (only while someone leads)
//   lead.treasury  points added to the leader's purse (0..100; used where no faction holds money)
//   ruler.<res>    (directives only) the ruler's faction resources: treasury | food | force | influence
// Conditions may read company.<key> (and company.runway: months of cash left, 99 when profitable)
// and lead.approval.

// ---------- the company block ----------

export const COMPANY = {
  // A world without its own numbers (project.world.company) starts with these.
  defaults: { name: 'The Company', productName: 'the product', cash: 3000000, revenue: 150000, burn: 420000, morale: 60, reputation: 50, product: 25, valuation: 30000000 },
  keys: ['cash', 'revenue', 'burn', 'morale', 'reputation', 'product', 'valuation'],
  money: ['cash', 'revenue', 'burn', 'valuation'],
  labels: { cash: 'Cash', revenue: 'Revenue', burn: 'Burn', morale: 'Morale', reputation: 'Reputation', product: 'Product', valuation: 'Valuation' },
  hints: {
    cash: 'Money in the bank.', revenue: 'Money coming in each month.', burn: 'Money going out each month.', morale: 'How the staff feel (0 to 100).',
    reputation: 'What customers, press and investors think (0 to 100).', product: 'How close the next launch is (100 = ready).', valuation: 'What the company is worth on paper.'
  },
  workFrom: 540,              // office hours, minutes after midnight (09:00 to 19:00)
  workTo: 1140,
  productPerWorkHour: 0.04,   // product points per person working, per hour, at morale 50 (a launch takes weeks)
  staffPerWorker: 20,         // unnamed staff (the biggest crowd holding a workplace) count as one worker per this many in office hours
  hireJobs: ['backend engineer', 'designer', 'account executive', 'data scientist', 'product manager', 'recruiter', 'growth marketer', 'security engineer', 'sales lead', 'support lead'],
  hireTraits: ['ambitious, charming, a little too online', 'quiet, brilliant, allergic to meetings', 'loud, funny, sleeps with the wrong people', 'polished, ruthless, already eyeing your job', 'anxious, careful, secretly the best on the team'],
  crunchSpeed: 1.8,           // product speed while a crunch runs
  moraleDrift: 0.02,          // per hour, toward what the staff and reputation say it should be
  revenueDrift: 0.004,        // per hour, toward what reputation and launches support
  valuationDrift: 0.01,       // per hour, toward revenue times the market's multiple
  reputationDrift: 0.003,     // per hour, toward 50: yesterday's headlines fade
  history: 48,                // snapshots kept for the trend arrows
  trendSpan: 12,              // compare with the snapshot this many ticks back
  launch: { reputation: 8, revenue: 20, valuation: 15, morale: 6 },
  flop: { reputation: -10, revenue: -6, valuation: -10, morale: -8 },
  broke: { morale: -20, approval: -15 },
  lines: {
    launch: ['Launch day: {product} ships. The servers hold, the reviews are kind, and someone cries in the toilets from relief.', '{product} goes live at nine. By noon it is trending and sales are ringing a bell nobody knew they had.'],
    flop: ['{product} launches half-finished. It crashes on stage in the demo and the clip is everywhere by evening.', 'The launch of {product} is a disaster: the sign-up page breaks and the first reviews are brutal.'],
    broke: ['The money runs out. Payroll bounces, and the whole company learns it from their banking apps.'],
    offer: ['{rival} wants to buy {company}: {amount} on the table, an answer by the end of the month.'],
    raise: ['You raise {amount} from investors. They want a board seat, weekly numbers and your phone number.', 'You close a round of {amount}. The term sheet has a clause about you personally that you sign without reading twice.'],
    raiseFail: ['The investors pass. One of them tells a journalist exactly why.', 'You pitch all week and come back with nothing but advice.'],
    acquire: ['You buy {faction} for {amount}. Their staff find out from the press release.'],
    acquireFail: ['You make an offer for {faction}. They laugh at the number and leak it.'],
    sell: ['You sell {company} to {rival} for {amount}. You keep the title for now; the new owners keep everything else.']
  }
};

// Company rows for WORLD_EVENTS (fired at random in rules mode at the company scale).
export const COMPANY_EVENTS = [
  { id: 'deadline', name: 'Deadline', scales: ['company'], subject: 'world', weight: 1.2, when: [], effects: { 'company.morale': -3, 'people.energy': -5, 'people.fun': -3, memory: 4 },
    lines: ['The deadline for {product} moves up a week. Nobody says anything in the meeting; everyone says something in the toilets.', 'A deadline lands on everyone at once; the office smells of cold coffee and panic.'] },
  { id: 'outage', name: 'Outage', scales: ['company'], subject: 'world', weight: 1, when: ['company.product > 10'], effects: { 'company.reputation': -6, 'company.revenue': -3, 'company.morale': -4, 'people.energy': -6, 'people.fun': -4, 'lead.approval': -2, memory: 7 },
    lines: ['{product} goes down for three hours in the middle of the day. Customers scream on every channel; someone pushed straight to production.', 'An outage takes {product} offline overnight, and the engineer on call does not answer for forty minutes.'] },
  { id: 'bug', name: 'A bad bug', scales: ['company'], subject: 'world', weight: 1.1, when: [], effects: { 'company.product': -5, 'company.morale': -2, memory: 4 },
    lines: ['A bug nobody can reproduce eats a week of work on {product}.', 'QA finds the bug that breaks everything two days before the demo.'] },
  { id: 'new-hire', name: 'A new hire', scales: ['company'], subject: 'world', weight: 0.9, when: ['company.cash > 0'], effects: { 'company.burn': 2, 'company.product': 2, 'company.morale': 1, memory: 3 },
    lines: ['A new engineer starts on Monday and asks, loudly, why nothing has tests.', 'A new hire in sales arrives with a tan, a client list and no shame.'] },
  { id: 'resignation', name: 'Resignations', scales: ['company'], subject: 'world', weight: 0.8, when: ['company.morale < 55'], effects: { 'company.burn': -2, 'company.product': -3, 'company.morale': -3, memory: 4 },
    lines: ['Two people from support hand in their notice on the same morning. They will not say where they are going.', 'A senior engineer quits by email at 2 a.m. The email is long and names names.'] },
  { id: 'poached', name: 'A recruiter calls', scales: ['company'], subject: 'person', weight: 0.7, when: [], effects: { 'people.drive': 5, memory: 6 },
    lines: ['{name} takes a call from a recruiter at {rival} in the stairwell, and does not say no.', '{name} gets an offer from {rival}: thirty percent more and a better title.'] },
  { id: 'promotion', name: 'Promotion', scales: ['company'], subject: 'person', weight: 0.6, when: [], effects: { 'people.fun': 10, 'company.morale': 1, memory: 6 },
    lines: ['{name} is promoted, and three people who wanted the job stop speaking to them.', 'Word goes round that {name} got the promotion. Nobody can say exactly what they did to deserve it.'] },
  { id: 'office-romance', name: 'Office romance', scales: ['company'], subject: 'couple', weight: 1.1, when: ['couple.attraction > 45'], effects: { 'relation.attraction': 12, 'relation.affinity': 6, 'people.drive': -10, memory: 7 },
    lines: ['{name} and {other} are caught in the supply cupboard after hours, shirts half unbuttoned, and the story is everywhere by lunch.', '{name} and {other} leave the bar together and arrive at work together, in yesterday\'s clothes.', 'Someone opens the dark meeting room and finds {name} bent over the table with {other} behind them, trousers round their ankles.'] },
  { id: 'affair-exposed', name: 'Affair exposed', scales: ['company'], subject: 'couple', weight: 0.5, when: ['couple.attraction > 60'], effects: { 'relation.trust': -8, 'company.reputation': -2, 'company.morale': -2, 'lead.approval': -1, memory: 8 },
    lines: ['Screenshots of the messages between {name} and {other} land in the all-staff channel. The explicit ones.', 'HR opens a file on {name} and {other}. Everyone already knows why.'] },
  { id: 'exposed', name: 'A secret comes out', scales: ['company'], subject: 'person', weight: 0.6, when: ['person.secrets = yes'], effects: { 'company.reputation': -4, 'people.social': -10, 'lead.approval': -2, memory: 8 },
    lines: ['What {name} has been hiding is all over the office by noon.', 'Someone forwards proof of what {name} did to the whole company.'] },
  { id: 'leak', name: 'Leak', scales: ['company'], subject: 'world', weight: 0.8, when: [], effects: { 'company.reputation': -3, 'company.valuation': -5, 'lead.approval': -3, memory: 7 },
    lines: ['The roadmap for {product} leaks to the press, with your comments in the margins.', 'A recording of the last leadership meeting turns up online. Somebody in the room made it.'] },
  { id: 'lawsuit', name: 'Lawsuit', scales: ['company'], subject: 'world', weight: 0.5, when: [], effects: { 'company.cash': -5, 'company.reputation': -3, memory: 6 },
    lines: ['A former employee sues for wrongful dismissal and has the receipts.', 'A patent troll files against {product}. The lawyers bill by the minute.'] },
  { id: 'competitor', name: 'Competitor move', scales: ['company'], subject: 'world', weight: 1, when: [], effects: { 'company.reputation': -2, 'company.revenue': -4, 'company.valuation': -4, 'company.morale': -2, memory: 5 },
    lines: ['{rival} ships a copy of {product} at half the price and buys the whole first page of search results.', '{rival} poaches your biggest client over one long lunch.'] },
  { id: 'investor-pressure', name: 'Investor pressure', scales: ['company'], subject: 'world', weight: 1, when: ['company.runway < 9'], effects: { 'company.morale': -3, 'lead.approval': -3, memory: 5 },
    lines: ['The investors want a call. Tonight. They have looked at the burn rate.', 'A board member forwards an article about companies that ran out of runway, with no comment.'] },
  { id: 'offer', name: 'An offer to buy', scales: ['company'], subject: 'world', weight: 0.4, when: ['company.reputation > 50'], effects: { 'company.valuation': 6, memory: 6 },
    lines: ['{rival} makes an offer to buy the company. The number has a lot of zeros and a lot of conditions.'] },
  { id: 'layoff-rumour', name: 'Layoff rumours', scales: ['company'], subject: 'world', weight: 0.9, when: ['company.runway < 6'], effects: { 'company.morale': -6, 'people.fun': -4, memory: 5 },
    lines: ['A rumour runs through the office: layoffs before the end of the month. People start taking their plants home.'] },
  { id: 'viral', name: 'Goes viral', scales: ['company'], subject: 'world', weight: 0.6, when: [], effects: { 'company.reputation': 6, 'company.revenue': 5, 'company.valuation': 4, 'company.morale': 3, memory: 6 },
    lines: ['A video of someone using {product} goes viral. The servers creak; sales do not care.', 'A famous name posts about {product}, unpaid. Sign-ups triple overnight.'] },
  { id: 'big-client', name: 'Big client', scales: ['company'], subject: 'world', weight: 0.7, when: [], effects: { 'company.revenue': 7, 'company.cash': 3, 'company.morale': 2, memory: 5 },
    lines: ['Sales closes the big contract. There is champagne in the kitchen at four in the afternoon.'] },
  { id: 'drinks', name: 'Drinks after work', scales: ['company'], subject: 'place', weight: 0.8, when: [], effects: { 'people.social': 8, 'people.drive': 5, 'people.fun': 5, memory: 3 },
    lines: ['Someone brings a crate of beer up to {place} at six and nobody goes home.', 'Friday drinks at {place} get loud; somebody says what everyone thinks about the boss.'] },
  { id: 'expenses', name: 'Fiddled expenses', scales: ['company'], subject: 'person', weight: 0.5, when: [], effects: { 'company.cash': -1, memory: 5 },
    lines: ['{name} expenses a "client dinner" that was clearly a date, and the hotel room after it.', '{name} has been padding their expenses for months, and finance finally notices.'] },
  { id: 'burst-pipe', name: 'Burst pipe', scales: ['company'], subject: 'place', weight: 0.3, when: [], effects: { 'people.fun': -4, 'company.product': -1, memory: 4 },
    lines: ['A pipe bursts above {place}. Laptops are rescued in bin bags.'] },
  { id: 'court-fight', name: 'Court fight', scales: ['company'], subject: 'pair', weight: 0.3, when: ['stance.war = true'], effects: { 'faction.treasury': -5, 'rival.treasury': -5, 'faction.influence': -2, 'rival.influence': -2, 'company.cash': -2, memory: 6 },
    lines: ['{faction} and {rival} trade filings in court; the only winners are the lawyers.', 'A judge lets {faction} subpoena the emails of {rival}. Some of them are embarrassing.'] }
];

// Company rows for FACTION_ACTIONS (departments, rivals and investors). Only these run at the
// company scale; the government rows (taxes, raids, wars) run everywhere else. `between`:
// 'departments' pairs only factions with staff here (internal politics), 'companies' pairs only
// where one side has nobody here (a rival or an investor: lawsuits, price wars).
export const COMPANY_FACTION_ACTIONS = [
  { id: 'budget_grab', name: 'grab budget', scales: ['company'], between: 'departments', weight: 1, when: ['faction.treasury < 60'], target: 'other',
    effects: { 'faction.treasury': 6, 'rival.treasury': -6, 'stance.tension': 6, 'stance.affinity': -4 },
    lines: ['{faction} grabs budget from {rival} in the planning meeting.', '{faction} gets a headcount line moved from {rival} with one spreadsheet and a smile.'] },
  { id: 'poach', name: 'poach people', scales: ['company'], weight: 0.9, when: ['stance.affinity < 20', 'faction.treasury > 25'], target: 'other',
    effects: { 'faction.force': 6, 'rival.force': -6, 'faction.treasury': -3, 'stance.tension': 8, memory: 5 },
    lines: ['{faction} poaches two of the best people from {rival}.', '{faction} takes the star of {rival} out for dinner and brings back a signature.'] },
  { id: 'ship', name: 'ship something', scales: ['company'], weight: 0.9, when: ['faction.force > 45'], target: 'none',
    effects: { 'faction.influence': 5, 'faction.treasury': 2 },
    lines: ['{faction} ships something on time, for once, and makes sure everyone hears about it.'] },
  { id: 'hype', name: 'hype itself', scales: ['company'], weight: 0.8, when: ['faction.influence < 60'], target: 'none',
    effects: { 'faction.influence': 6, 'faction.treasury': -3 },
    lines: ['{faction} floods the trade press with puff pieces.', '{faction} books the big keynote slot and oversells it.'] },
  { id: 'hire_spree', name: 'go on a hiring spree', scales: ['company'], weight: 0.8, when: ['faction.treasury > 50', 'faction.food < 70'], target: 'none',
    effects: { 'faction.food': 8, 'faction.force': 4, 'faction.treasury': -7 },
    lines: ['{faction} goes on a hiring spree.'] },
  { id: 'cut_corners', name: 'cut corners', scales: ['company'], weight: 1, when: ['faction.treasury < 30'], target: 'none',
    effects: { 'faction.treasury': 7, 'faction.influence': -3, 'faction.force': -2 },
    lines: ['{faction} cuts corners to make its numbers.', '{faction} quietly drops the testing nobody checks.'] },
  { id: 'partner', name: 'team up', scales: ['company'], between: 'departments', weight: 0.7, when: ['stance.affinity >= 15', 'stance.war = false'], target: 'other',
    effects: { 'faction.treasury': 3, 'rival.treasury': 3, 'stance.trust': 5, 'stance.tension': -5 },
    lines: ['{faction} and {rival} team up on a project and both take the credit.'] },
  { id: 'sabotage', name: 'sabotage', scales: ['company'], weight: 1, when: ['stance.affinity < -15'], target: 'other',
    effects: { 'rival.influence': -6, 'rival.force': -2, 'stance.tension': 10, 'stance.trust': -8, memory: 6 },
    lines: ['{faction} quietly sabotages a launch of {rival}.', '{faction} leaks something ugly about {rival} to a journalist.'] },
  { id: 'price_war', name: 'start a price war', scales: ['company'], between: 'companies', weight: 0.8, when: ['stance.tension >= 45', 'stance.war = false'], target: 'other',
    effects: { 'faction.treasury': -4, 'rival.treasury': -4, 'faction.influence': 3, 'stance.tension': 8 },
    lines: ['{faction} starts a price war with {rival}.'] },
  { id: 'sue', name: 'sue', scales: ['company'], between: 'companies', weight: 1.2, when: ['stance.tension >= 70', 'stance.war = false', 'faction.treasury > 30'], target: 'other',
    effects: { 'stance.war': true, 'stance.tension': 15, memory: 8 },
    lines: ['{faction} sues {rival}.', 'Lawyers for {faction} serve papers on {rival}.'] },
  { id: 'settle', name: 'settle out of court', scales: ['company'], between: 'companies', weight: 2, when: ['stance.war = true', 'faction.treasury < 35'], target: 'other',
    effects: { 'stance.war': false, 'stance.treaty': 'settlement', 'stance.tension': -30, 'faction.treasury': -6, memory: 7 },
    lines: ['{faction} settles with {rival} out of court.'] }
];

// ---------- the leader ----------

export const LEAD = {
  startApproval: 55,
  drift: 0.05,             // per tick (at an hour or more per tick), toward what people and the mood say
  opinionDecay: 0.995,     // per tick, every personal opinion of you fades toward neutral
  opinionWeight: 0.6,      // approval target: this much from personal opinions, the rest from the mood
  history: 60,
  trendSpan: 12,
  crisisBelow: 20,         // below this approval a crisis may strike each tick
  crisisChance: 0.05,
  startTreasury: 50,
  reactionsMax: 2          // people who react out loud to one order
};

// When approval collapses (lines use {title}, {company}, {name}: the angriest person).
export const LEAD_CRISES = {
  house: ['The others hold a house meeting without you, and {name} does most of the talking.', 'You come home to find the rota torn down and a note on the fridge about who should be in charge.'],
  town: ['A petition to remove the {title} goes round the pub; {name} signed first.', 'Someone paints what they think of the {title} across the town hall doors.'],
  company: ['The board calls an emergency meeting about the {title}, and does not invite you.', '{name} goes to the investors behind your back with a plan to replace you.', 'An anonymous post about what it is like to work for you hits the front page.'],
  city: ['A crowd gathers outside your offices chanting for the {title} to go; {name} is seen in it.', 'Council members meet in secret to discuss a vote against you.'],
  country: ['A plot against the {title} is uncovered; {name} knew about it.', 'Garrisons in the provinces stop answering your letters.'],
  world: ['Three of your own governors refuse your orders in one week.', 'A pretender raises a banner against the {title}, and {name} does not denounce them.']
};

// One-on-ones: what someone gives away depends on what they think of you ({name}, {secret}, {goal}).
export const LEAD_MEET = {
  open: ['In private, {name} lowers their voice and tells you what they never meant to tell anyone. {secret}', '{name} closes the door, sits down and finally comes clean. {secret}'],
  guarded: ['{name} is polite and careful. All you learn is that they mean to {goal}.', '{name} smiles a lot and tells you nothing except that they want to {goal}.'],
  hostile: ['{name} spends the one-on-one staring past your shoulder and answering in single words.', '{name} asks if this is the meeting where they get fired.']
};

// Investigations ({name}: who it points at, {secret}).
export const LEAD_INVESTIGATE = {
  found: ['The trail leads to {name}. The messages are all there, timestamped.', 'Your people name {name} as the one who has been talking, and show you why.'],
  plot: ['Your agents name {name} as the one whispering against you.'],
  nothing: ['You find nothing, and now everyone knows you were looking.']
};

// How people react out loud when an order hits them hard ({name}).
export const LEAD_REACTIONS = {
  good: ['{name} grins at the news.', '{name} cannot hide how pleased they are.', '{name} says, to nobody in particular, "About time."'],
  bad: ['{name} slams a door.', '{name} goes very quiet and very red.', '{name} mutters something about you that would get them fired.', '{name} starts writing a very long message to someone.']
};

// Directives. Each row:
//   id, scales, name (or names by scale), hint, target: null | 'person' | 'department' (a faction
//   with members) | 'rival' (a faction without members) | 'faction' (any but your own) | 'place',
//   text: 'required' | 'optional' (your words), options: [{ id, name, ...overrides }] (raise or cut),
//   requires: 'factions' | 'ruler' | 'war' | 'peace' | 'rivals' | 'departments' | 'offer',
//   special: what the engine does besides the effects (hire, remove, launch, raise...),
//   effects (paths above), approval (points), opinion: { all, target, friends, foes, members },
//   lines (or linesBy scale) with {name} {faction} {rival} {place} {text} {company} {product} {title}.
// Lines are said to you ("You fire ...").
const GOV = ['town', 'city', 'country', 'world'];
const ACTORS = ['city', 'country', 'world'];
const ALL = ['house', 'town', 'company', 'city', 'country', 'world'];

export const LEAD_DIRECTIVES = [
  // ----- company -----
  { id: 'hire', scales: ['company'], name: 'Hire', hint: 'Bring someone new in. Costs money, speeds the work.', target: 'department', special: 'hire',
    effects: { 'company.burn': 3, 'company.morale': 1, 'faction.food': 6, 'faction.force': 3 }, approval: 1, opinion: { members: 4 },
    lines: ['You hire {name} into {faction}. They start on Monday and already have opinions.', 'You sign off on a new hire for {faction}: {name}, poached with a fat package.'] },
  { id: 'fire', scales: ['house', 'company', ...GOV], names: { house: 'Kick out', company: 'Fire', town: 'Banish', city: 'Banish', country: 'Exile', world: 'Exile' },
    hint: 'Get rid of someone. Their friends will not forget.', target: 'person', special: 'remove',
    effects: { 'company.burn': -3, 'company.morale': -4 }, approval: -4, opinion: { target: -80, friends: -18, foes: 10, all: -3 },
    linesBy: {
      house: ['You tell {name} to pack and be gone by the weekend. The house goes silent.'],
      company: ['You fire {name}. Security walks them out with a cardboard box while the whole floor pretends not to watch.', 'You call {name} into a glass room and fire them in four minutes flat.'],
      town: ['You banish {name} from town. They leave on the morning bus, and half the street watches from behind curtains.'],
      city: ['You banish {name} from the city. The watch escorts them to the gates.'],
      country: ['You exile {name}. They are put on a ship with one trunk and a guard.'],
      world: ['You exile {name} to the far end of the world.']
    } },
  { id: 'promote', scales: ['company'], name: 'Promote', hint: 'Lift someone up. They love you; their rivals do not.', target: 'person', special: 'promote',
    effects: { 'people.fun': 12, 'company.morale': 1 }, approval: 1, opinion: { target: 30, friends: 6, foes: -10 },
    lines: ['You promote {name}. Their rivals find out from the org chart.', 'You give {name} the big title, the raise and the corner desk.'] },
  { id: 'budget', scales: ['company'], name: 'Set a budget', hint: 'Give a department more money, or less.', target: 'department', requires: 'departments',
    options: [
      { id: 'up', name: 'Raise it', effects: { 'faction.treasury': 18, 'faction.force': 4, 'company.burn': 4 }, approval: 1, opinion: { members: 12, all: -1 },
        lines: ['You raise the budget of {faction}. They order new laptops before the meeting ends.'] },
      { id: 'down', name: 'Cut it', effects: { 'faction.treasury': -18, 'faction.force': -3, 'company.burn': -4 }, approval: -2, opinion: { members: -15 },
        lines: ['You cut the budget of {faction}. Their lead takes it badly, in public.'] }
    ] },
  { id: 'crunch', scales: ['company'], name: 'Crunch', hint: 'Nobody goes home. The product moves fast; people break.', target: null,
    effects: { state: { kind: 'crunch', ticks: 24, severity: 80 }, 'company.morale': -6, 'people.energy': -8 }, approval: -5, opinion: { all: -6 },
    lines: ['You call a crunch: weekends cancelled, dinner delivered to desks, nobody leaves before ten.', 'You send the email: until {product} ships, nobody has a life.'] },
  { id: 'dayoff', scales: ['company'], name: 'Day off', hint: 'Send everyone home. Morale up, a day of work lost.', target: null,
    effects: { 'company.morale': 10, 'company.product': -2, 'people.fun': 15, 'people.energy': 15, 'people.social': 6 }, approval: 6, opinion: { all: 6 },
    lines: ['You give everyone the day off. The office empties in eleven minutes.', 'You close the office for a day. Someone books the whole team into the bar.'] },
  { id: 'launch', scales: ['company'], name: 'Launch now', hint: 'Ship it now. Ready means a hit; early is a gamble.', target: null, special: 'launch',
    effects: {}, approval: 0, opinion: { all: 2 }, lines: [] },
  { id: 'raise', scales: ['company'], name: 'Raise money', hint: 'Sell a slice to investors. Works better with a good reputation.', target: null, special: 'raise',
    effects: {}, approval: 2, opinion: { all: 2 }, lines: [] },
  { id: 'cutcosts', scales: ['company'], name: 'Cut costs', hint: 'Less burn, worse coffee, fewer friends.', target: null,
    effects: { 'company.burn': -15, 'company.morale': -6, 'company.reputation': -1, 'people.fun': -5 }, approval: -4, opinion: { all: -5 },
    lines: ['You cut costs: no more free lunch, economy flights, and the good coffee machine goes back.', 'You freeze hiring and kill three projects nobody will admit they loved.'] },
  { id: 'layoffs', scales: ['company'], name: 'Layoffs', hint: 'Cut a fifth of the staff. Saves a fortune, scars everyone.', target: null,
    effects: { 'company.burn': -30, 'company.morale': -16, 'company.product': -6, 'company.reputation': -4, 'crowd.population': -20, 'people.fun': -10, 'people.social': -6, memory: 8 },
    approval: -12, opinion: { all: -14 },
    lines: ['You lay off a fifth of the company by video call at 8 a.m. Badges stop working mid-sentence.', 'You announce the layoffs in a two-line email and leave for the airport.'] },
  { id: 'bonus', scales: ['company'], name: 'Pay a bonus', hint: 'Spend cash to buy love.', target: null,
    effects: { 'company.cash': -4, 'company.morale': 12, 'people.fun': 10 }, approval: 8, opinion: { all: 8 },
    lines: ['You pay everyone a bonus. The bar is full by six.'] },
  { id: 'sue', scales: ['company'], name: 'Sue a rival', hint: 'Lawyers instead of products.', target: 'rival', requires: 'rivals',
    effects: { 'stance.war': true, 'stance.tension': 30, 'company.cash': -2 }, approval: 1, opinion: { all: 1 },
    lines: ['You sue {faction}. The press release goes out before the papers are served.'] },
  { id: 'acquire', scales: ['company'], name: 'Buy a rival', hint: 'Spend a third of the cash to swallow them.', target: 'rival', requires: 'rivals', special: 'acquire',
    effects: {}, approval: 3, opinion: { all: -2 }, lines: [] },
  { id: 'sell', scales: ['company'], name: 'Sell the company', hint: 'Take the offer on the table.', target: null, requires: 'offer', special: 'sell',
    effects: {}, approval: -4, opinion: { all: -8 }, lines: [] },
  { id: 'investigate', scales: ['company', 'city', 'country', 'world'], name: 'Investigate a leak', hint: 'Find out who has been talking. Everyone feels watched.', target: null, special: 'investigate',
    effects: { 'company.morale': -3 }, approval: -1, opinion: { all: -2 }, lines: [] },
  // ----- government (town, city, country, world) -----
  { id: 'taxup', scales: GOV, name: 'Raise taxes', hint: 'More money for you, less love.', target: null,
    effects: { 'ruler.treasury': 10, 'lead.treasury': 12, 'crowd.mood': -5, 'crowd.loyalty': -4, 'crowd.wealth': -3, 'people.fun': -3 }, approval: -6, opinion: { all: -6 },
    lines: ['You raise taxes. The collectors go out the same afternoon.', 'You put a new tax on everything people actually buy.'] },
  { id: 'taxdown', scales: GOV, name: 'Cut taxes', hint: 'Popular, and the purse feels it.', target: null,
    effects: { 'ruler.treasury': -8, 'lead.treasury': -10, 'crowd.mood': 5, 'crowd.loyalty': 3, 'crowd.wealth': 2 }, approval: 5, opinion: { all: 5 },
    lines: ['You cut taxes. People toast you in the taverns, for now.'] },
  { id: 'build', scales: GOV, name: 'Build', hint: 'Spend on a place: roads, halls, walls.', target: 'place',
    effects: { 'ruler.treasury': -10, 'lead.treasury': -10, 'crowd.wealth': 4, 'crowd.mood': 3 }, approval: 3, opinion: { all: 2 },
    lines: ['You order new building at {place}: scaffolding goes up within the week.', 'You pave the streets of {place} and put your name on the stone.'] },
  { id: 'fund', scales: ACTORS, name: 'Fund a faction', hint: 'Money for one group; the rest notice.', target: 'faction', requires: 'factions',
    effects: { 'faction.treasury': 12, 'ruler.treasury': -8, 'lead.treasury': -8 }, approval: 0, opinion: { members: 15, all: -2 },
    lines: ['You send gold to {faction}, with a letter reminding them who sent it.'] },
  { id: 'police', scales: GOV, names: { town: 'Send the constables', city: 'Send the watch', country: 'Send the army', world: 'Send the legions' },
    hint: 'Order by force: loyalty up, love down.', target: 'place',
    effects: { 'crowd.loyalty': 6, 'crowd.mood': -6, 'ruler.force': -2, 'people.fun': -4, memory: 6 }, approval: -3, opinion: { all: -4 },
    lines: ['You send armed men into {place}. Doors are kicked in; the streets go quiet.', 'You put {place} under curfew and the patrols do not ask twice.'] },
  { id: 'festival', scales: GOV, name: 'Throw a festival', hint: 'Bread, wine and music on your purse.', target: 'place',
    effects: { state: { kind: 'festival', ticks: 2, severity: 50 }, 'crowd.mood': 7, 'people.fun': 10, 'people.drive': 4, 'ruler.treasury': -6, 'lead.treasury': -8 }, approval: 5, opinion: { all: 5 },
    lines: ['You throw a festival at {place}: wine in the fountains and bodies in the streets till dawn.'] },
  { id: 'policy', scales: ACTORS, name: 'Policy toward a faction', hint: 'Favour them or crack down on them.', target: 'faction', requires: 'factions',
    options: [
      { id: 'favour', name: 'Favour them', effects: { 'faction.influence': 6, 'stance.affinity': 15, 'stance.trust': 10, 'stance.tension': -10 }, approval: 0, opinion: { members: 18, all: -1 },
        lines: ['You favour {faction}: seats at your table, contracts and a blind eye.'] },
      { id: 'crush', name: 'Crack down', effects: { 'faction.influence': -8, 'faction.force': -5, 'stance.affinity': -20, 'stance.tension': 15, memory: 7 }, approval: -1, opinion: { members: -25 },
        lines: ['You crack down on {faction}: arrests at dawn, their halls sealed.'] }
    ] },
  { id: 'appoint', scales: GOV, name: 'Appoint', hint: 'Give someone an office and your trust.', target: 'person', special: 'appoint',
    effects: { 'people.fun': 8 }, approval: 1, opinion: { target: 30, friends: 5, foes: -8 },
    lines: ['You appoint {name} to your council. They bow a little too low.', 'You give {name} a chain of office and a seat at your right hand.'] },
  { id: 'negotiate', scales: ACTORS, name: 'Negotiate', hint: 'Talk instead of fight: trust up, tension down.', target: 'faction', requires: 'ruler',
    effects: { 'stance.trust': 12, 'stance.tension': -12, 'stance.affinity': 8 }, approval: 2, opinion: { all: 1 },
    lines: ['You sit down with {faction} and bargain late into the night.'] },
  { id: 'war', scales: ACTORS, name: 'Declare war', hint: 'Your faction against theirs.', target: 'faction', requires: 'ruler',
    effects: { 'stance.war': true, 'stance.treaty': '', 'stance.tension': 30, memory: 9 }, approval: 2, opinion: { members: -25 },
    lines: ['You declare war on {faction}. The bells ring and the recruiters go out.'] },
  { id: 'peace', scales: ACTORS, name: 'Make peace', hint: 'End a war you are in.', target: 'faction', requires: 'war',
    effects: { 'stance.war': false, 'stance.treaty': 'peace', 'stance.tension': -30, memory: 8 }, approval: 4, opinion: { all: 3, members: 10 },
    lines: ['You make peace with {faction}. Some call it wisdom; some call it surrender.'] },
  // ----- house -----
  { id: 'chores', scales: ['house'], name: 'Chore rota', hint: 'Order in the house; nobody thanks you.', target: null,
    effects: { 'people.fun': -4, 'people.social': 2 }, approval: -2, opinion: { all: -3 },
    lines: ['You put up a new chore rota. Someone draws a moustache on it within the hour.'] },
  { id: 'rent', scales: ['house'], name: 'Rent', hint: 'Ask more rent, or less.', target: null,
    options: [
      { id: 'up', name: 'Raise it', effects: { 'lead.treasury': 12, 'people.fun': -6 }, approval: -6, opinion: { all: -10 }, lines: ['You raise everyone\'s share of the rent. The kitchen goes very quiet.'] },
      { id: 'down', name: 'Lower it', effects: { 'lead.treasury': -10, 'people.fun': 6 }, approval: 6, opinion: { all: 8 }, lines: ['You lower everyone\'s share of the rent and cover the gap yourself.'] }
    ] },
  { id: 'guest', scales: ['house'], name: 'Invite a guest', hint: 'Someone new comes to stay.', target: null, text: 'optional', special: 'guest',
    effects: { 'people.social': 3, 'people.drive': 3 }, approval: 1, opinion: { all: 1 },
    lines: ['You invite {name} to stay. They arrive with one bag and a lot of charm.'] },
  { id: 'meeting', scales: ['house'], name: 'House meeting', hint: 'Everyone in one room, now.', target: null, special: 'gather',
    effects: { 'people.social': 8, 'people.fun': -2 }, approval: 2, opinion: { all: 1 },
    lines: ['You call a house meeting at {place}. Everyone comes; nobody sits down.'] },
  // ----- every scale -----
  { id: 'announce', scales: ALL, names: { house: 'House rule', company: 'Announce', town: 'Decree', city: 'Decree', country: 'Decree', world: 'Decree' },
    hint: 'Say it in your own words; everyone hears it.', target: null, text: 'required', special: 'announce',
    effects: { 'company.morale': -1 }, approval: -1, opinion: { all: -1 },
    linesBy: { house: ['New house rule: "{text}"'], company: ['You announce to the whole company: "{text}"'], town: ['By your decree: "{text}"'], city: ['By your decree: "{text}"'], country: ['By royal decree: "{text}"'], world: ['By your word, across the world: "{text}"'] } },
  { id: 'goal', scales: ALL, name: 'Set a goal', hint: 'Tell everyone what matters now.', target: null, text: 'required', special: 'goal',
    effects: { 'company.product': 1 }, approval: 0, opinion: {},
    lines: ['You set the goal for everyone: "{text}"'] },
  { id: 'meet', scales: ALL, name: 'One-on-one', hint: 'Talk to one person in private. They may tell you things.', target: 'person', special: 'meet',
    effects: {}, approval: 0, opinion: { target: 10 }, lines: [] }
];

// Free text without a model: the first row whose words appear picks the directive (only rows
// available at the world's scale count). `up` / `down` words pick an option.
export const LEAD_KEYWORDS = [
  { id: 'layoffs', words: ['lay off', 'layoff', 'layoffs', 'downsize', 'redundancies', 'cut staff', 'restructure'] },
  { id: 'fire', words: ['fire', 'sack', 'let go', 'terminate', 'kick out', 'evict', 'exile', 'banish', 'get rid of'] },
  { id: 'hire', words: ['hire', 'recruit', 'headhunt', 'bring in'] },
  { id: 'promote', words: ['promote', 'promotion'] },
  { id: 'bonus', words: ['bonus', 'pay rise', 'free lunch', 'pizza'] },
  { id: 'dayoff', words: ['day off', 'go home early', 'time off', 'long weekend'] },
  { id: 'crunch', words: ['crunch', 'overtime', 'work all night', 'nobody goes home', 'weekend work', 'stays late', 'stay late', 'work late', 'until it ships', 'all hands on deck', 'no days off'] },
  { id: 'launch', words: ['launch', 'ship it', 'release it'] },
  { id: 'raise', words: ['raise money', 'raise funds', 'fundraise', 'investors', 'new round'] },
  { id: 'cutcosts', words: ['cut costs', 'save money', 'austerity', 'tighten'] },
  { id: 'investigate', words: ['investigate', 'leak', 'leaked', 'mole', 'spy'] },
  { id: 'sell', words: ['sell the company', 'accept the offer', 'sell out'] },
  { id: 'acquire', words: ['acquire', 'merge', 'takeover', 'take over', 'buy out', 'buy', 'purchase'] },
  { id: 'sue', words: ['sue', 'lawsuit'] },
  { id: 'taxup', words: ['raise taxes', 'raise tax', 'more tax', 'tax hike', 'increase taxes'] },
  { id: 'taxdown', words: ['cut taxes', 'lower taxes', 'cut tax', 'lower tax', 'abolish tax'] },
  { id: 'war', words: ['declare war', 'invade', 'attack', 'march on'] },
  { id: 'peace', words: ['make peace', 'peace', 'truce', 'ceasefire'] },
  { id: 'negotiate', words: ['negotiate', 'treaty', 'talks with', 'envoy'] },
  { id: 'police', words: ['police', 'army', 'troops', 'soldiers', 'crack down', 'curfew', 'watch'] },
  { id: 'festival', words: ['festival', 'party', 'celebrate', 'feast', 'parade'] },
  { id: 'build', words: ['build', 'construct', 'repair', 'pave'] },
  { id: 'appoint', words: ['appoint', 'make them minister', 'chancellor'] },
  { id: 'fund', words: ['fund', 'subsidise', 'subsidize'] },
  { id: 'policy', words: ['favour', 'favor', 'support'] },
  { id: 'budget', words: ['budget', 'more money', 'less money', 'funding', 'headcount'] },
  { id: 'chores', words: ['chore', 'chores', 'clean', 'tidy', 'washing up', 'rota'] },
  { id: 'rent', words: ['rent'] },
  { id: 'guest', words: ['invite', 'guest', 'visitor', 'have someone over'] },
  { id: 'meeting', words: ['house meeting', 'meeting', 'everyone together', 'gather'] },
  { id: 'meet', words: ['one on one', 'one-on-one', 'talk to', 'meet with', 'call in', 'speak to'] },
  { id: 'goal', words: ['goal', 'target', 'mission', 'focus on', 'priority'] }
];

/** Words that pick the "up" or "down" option of a directive with options (budget, rent, policy). */
export const LEAD_OPTION_WORDS = {
  up: ['raise', 'more', 'increase', 'up', 'favour', 'favor', 'support', 'boost'],
  down: ['cut', 'less', 'lower', 'reduce', 'down', 'crush', 'crack down', 'punish', 'slash']
};
