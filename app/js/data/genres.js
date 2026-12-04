// Genres: a craft directive, idea seeds for "Surprise me" (they also work with no model at all),
// an accent colour and an ambience id used by the living-image engine and the reader backdrop.
// ambience: embers | rain | snow | dust | stars | petals | neon | fog | ash | fireflies | none

export const GENRES = [
  {
    id: 'fantasy', name: 'Fantasy', accent: '#c9a227', ambience: 'fireflies',
    blurb: 'Kingdoms, magic with a price, old things waking.',
    directive: 'Genre: fantasy. Magic has rules and a cost, and the world has history that shows in its ruins, songs and grudges. Wonder is specific: name the spell, the beast, the coin. Avoid chosen-one shortcuts; power is earned or paid for.',
    seeds: [
      'A tax collector discovers the village he was sent to ruin is the only thing keeping a buried god asleep.',
      'The last dragon is dying, and the three kingdoms that hunted her kind now compete to keep her alive.',
      'A hedge witch inherits a debt owed to the sea, and the tide comes to collect one memory a night.'
    ]
  },
  {
    id: 'dark-fantasy', name: 'Dark fantasy', accent: '#8b1e2d', ambience: 'ash',
    blurb: 'Grim worlds, hard bargains, monsters with reasons.',
    directive: 'Genre: dark fantasy. The world is harsh and indifferent; victories cost blood and leave marks. Monsters have reasons and people can be worse. Faith, hunger and fear drive everyone. Keep hope small, real and expensive.',
    seeds: [
      'A plague doctor finds the cure works, as long as someone else is chosen to carry the sickness.',
      'A mercenary company is hired to defend a monastery from the saint it worships.',
      'Every winter the forest takes one villager. This year it sent one back.'
    ]
  },
  {
    id: 'scifi', name: 'Science fiction', accent: '#3fb8ff', ambience: 'stars',
    blurb: 'Deep space, strange minds, consequences of invention.',
    directive: 'Genre: science fiction. Technology is concrete and lived-in: it breaks, it costs, it reshapes how people love and work. One big idea carries the story; follow its consequences honestly. Keep the human scale in every wide shot.',
    seeds: [
      'A generation ship wakes its crew two hundred years early, and will not say why.',
      'A translator realises the alien delegation is not negotiating a treaty but reading humanity its last rites.',
      'On a tidally locked world, a courier runs the line between endless day and endless night with a package that hums.'
    ]
  },
  {
    id: 'cyberpunk', name: 'Cyberpunk', accent: '#ff2e88', ambience: 'neon',
    blurb: 'Neon, chrome, debt and data.',
    directive: 'Genre: cyberpunk. High tech, low life: corporations own the sky and everyone is in debt to someone. Slang is fast and local. Bodies are modifiable and so is memory. Jobs go wrong; loyalty is the only currency that holds.',
    seeds: [
      'A repo agent is sent to reclaim a set of synthetic eyes from a client who has seen something worth more than the eyes.',
      'A dead idol\'s personality backup hires a washed-up fixer to find out who murdered her.',
      'The city\'s rain is an ad platform. Tonight it starts spelling one person\'s name.'
    ]
  },
  {
    id: 'horror', name: 'Horror', accent: '#7a0c0c', ambience: 'fog',
    blurb: 'Dread that builds, things that should not be.',
    directive: 'Genre: horror. Dread comes first and builds through wrong details, not through gore alone. Show less than the reader fears; when you show it, show it completely. The threat has rules the characters learn too late. No rescue arrives on schedule.',
    seeds: [
      'A night-shift nurse notices the same patient is admitted to a different room every night, and never discharged.',
      'A family moves into a house where every mirror is one second late.',
      'The search party found the missing hikers. The hikers insist they were never lost, and that there were only four of them.'
    ]
  },
  {
    id: 'romance', name: 'Romance', accent: '#ff5c8a', ambience: 'petals',
    blurb: 'Two people, one obstacle, a great deal of wanting.',
    directive: 'Genre: romance. The relationship is the plot. Build attraction through friction, attention and small risks; make the obstacle real and rooted in who these people are. Longing lives in specifics: hands, pauses, what is almost said.',
    seeds: [
      'Two rival bakers on the same street are forced to share one kitchen for a month after a fire.',
      'A bodyguard and the heir she protects have exactly one rule, and they keep nearly breaking it.',
      'He writes anonymous love letters for a living. Then a client hires him to write to the woman he loves.'
    ]
  },
  {
    id: 'erotica', name: 'Erotica', accent: '#e0115f', ambience: 'embers',
    blurb: 'Heat is the story. Adults only.',
    directive: 'Genre: erotica. Desire drives the plot and the sex is the point, written in full and never rushed. Tension, teasing and power shift before anyone is touched. Every encounter changes something between the people in it. All characters are adults.',
    seeds: [
      'A portrait painter and her sitter have three sessions left, and neither has mentioned what happened in the second.',
      'Two strangers are snowed into a mountain hut with one bed and a bottle of something strong.',
      'A strict librarian finds her own handwriting in the margins of a filthy novel she has never opened.'
    ]
  },
  {
    id: 'mystery', name: 'Mystery', accent: '#b08d57', ambience: 'rain',
    blurb: 'A question, clues in plain sight, a fair answer.',
    directive: 'Genre: mystery. Play fair: every clue the solution needs appears on the page before the answer does. Suspects lie for their own reasons. The detective sees what others overlook and is wrong at least once.',
    seeds: [
      'A locksmith is called to open a safe and finds a second, older locksmith dead inside it.',
      'Everyone at the dinner party received the same anonymous letter. Only the victim opened theirs.',
      'A small-town archivist notices a death certificate dated next Thursday.'
    ]
  },
  {
    id: 'thriller', name: 'Thriller', accent: '#e85d04', ambience: 'rain',
    blurb: 'A clock, a chase, a secret worth killing for.',
    directive: 'Genre: thriller. There is always a clock. Stakes escalate, plans fail in interesting ways, and every safe moment ends too soon. Keep chapters short and end them on a turn.',
    seeds: [
      'A flight attendant receives a note at 30,000 feet: one passenger is not who the manifest says, and the pilot knows.',
      'A forensic accountant finds her own signature on the transfers that are about to send her boss to prison.',
      'The kidnapper returns the child unharmed and asks for nothing. That is when the parents start to be afraid.'
    ]
  },
  {
    id: 'slice-of-life', name: 'Slice of life', accent: '#7cc47f', ambience: 'dust',
    blurb: 'Small days, real people, quiet change.',
    directive: 'Genre: slice of life. Small stakes that matter completely to the people living them. Routine, food, weather, neighbours, work. Change is gradual and shows in habits. Warmth without sugar; let awkwardness and tenderness sit together.',
    seeds: [
      'A retired sailor opens a noodle stand in a harbour town where nobody stays out past nine.',
      'Three housemates with opposite schedules share one kitchen, one cat and a single unspoken grudge.',
      'A night bus driver starts leaving books on the back seat for one regular passenger.'
    ]
  },
  {
    id: 'post-apocalyptic', name: 'Post-apocalyptic', accent: '#a3a86d', ambience: 'dust',
    blurb: 'After the end: scarcity, ruins, what people become.',
    directive: 'Genre: post-apocalyptic. The old world is a ruin people live inside and misunderstand. Scarcity sets every price. Communities form strange rules that make sense once you see what they survived. Kindness is a risk someone takes anyway.',
    seeds: [
      'A water trader arrives at a settlement that has not needed water in six years, and will not say how.',
      'The last working radio station plays one song a day. Today it played a name.',
      'Two scavengers find a sealed shelter whose occupants believe the war is still going.'
    ]
  },
  {
    id: 'isekai', name: 'Isekai / LitRPG', accent: '#6c5ce7', ambience: 'fireflies',
    blurb: 'Another world, a system, a second chance.',
    directive: 'Genre: isekai and LitRPG. Someone from our world lands in another with rules they can learn and exploit. Show the system through play, not exposition. Progress is satisfying and has side effects. The new world is full of people who were here first.',
    seeds: [
      'A burnt-out paramedic wakes as the healer class nobody picks, in a world where healing is illegal.',
      'A speedrunner is reborn into the game she mastered, one patch before the version she knows.',
      'He was summoned as the hero. The spell also brought the commuter standing next to him, and she is better at it.'
    ]
  },
  {
    id: 'historical', name: 'Historical', accent: '#9c6b3c', ambience: 'dust',
    blurb: 'A real past, lived from the inside.',
    directive: 'Genre: historical. The period is felt through work, food, money, manners and what could not be said. People hold the beliefs of their time, not ours. Use period detail as texture, never as a lecture.',
    seeds: [
      'A cartographer in 1580s Lisbon is paid to draw an island that every sailor swears is not there.',
      'A telephone operator in 1920s Shanghai overhears the same voice arranging two different futures for the city.',
      'In a Roman frontier fort, the quartermaster\'s ledgers begin to account for soldiers who died years ago.'
    ]
  },
  {
    id: 'superhero', name: 'Superhero', accent: '#f9c80e', ambience: 'none',
    blurb: 'Powers, masks, the cost of both.',
    directive: 'Genre: superhero. Powers are specific, limited and inconvenient at home. Identity is the real conflict: who you are in the mask against who you are without it. Collateral damage is counted. Villains believe they are right.',
    seeds: [
      'A city\'s most hated villain retires, and the hero who defined herself against him starts to come apart.',
      'His only power is that nobody remembers his face. The agency wants him. So does his ex.',
      'A support-class hero who can only boost others discovers what happens when she boosts herself.'
    ]
  },
  {
    id: 'western', name: 'Western', accent: '#c1440e', ambience: 'dust',
    blurb: 'Open land, thin law, long memories.',
    directive: 'Genre: western. Land and weather are characters. Law is far away and justice is personal. People talk little and mean all of it. Violence is quick, ugly and remembered.',
    seeds: [
      'A widow hires the man who killed her husband to drive her cattle north.',
      'A mapmaker rides into a town that has paid three surveyors to leave it off the map.',
      'Two bounty hunters carry the same poster, and the face on it is the stranger sharing their fire.'
    ]
  },
  {
    id: 'mythic', name: 'Myth and folklore', accent: '#4fb0a5', ambience: 'fog',
    blurb: 'Gods with appetites, bargains, old rules.',
    directive: 'Genre: myth and folklore. Gods and spirits are close, petty and bound by their own laws. Bargains are kept to the letter. Names, thresholds and hospitality have power. Fate can be argued with, at a price.',
    seeds: [
      'A ferryman on the river of the dead goes on strike.',
      'A girl wins a riddle contest against the winter and must now keep it as a guest.',
      'The trickster god loses a bet and has to tell the truth for one year.'
    ]
  }
];
