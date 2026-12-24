import type { GiftTask } from "./gift-role-examples"

// Match the job printed on the gift. Names can repeat, and bots with different
// jobs can share the same weekly routine. Keep private setup notes off the page.
const tasks = new Map<string, GiftTask>([
  [
    "news over coffee",
    {
      label: "Morning paper",
      prompt:
        "Show me a sample Monday paper with three fictional headlines about U.S. politics, world news and engineering.",
      reply:
        "Congress funds a new rail line. Two countries agree to share tracks. Engineers test a quieter wheel that could let trains run overnight. The big unknown is how much noise it cuts.",
      followUp: "Give me a dinner question",
      revised:
        "If the quieter trains could run overnight, would you use the extra capacity for cheaper freight or a sleeper train you could take instead of flying?",
    },
  ],
  [
    "shopping and lunch with friends",
    {
      label: "Plan lunch",
      prompt:
        "Plan a Saturday shopping trip with friends. We want lunch and everyone needs to be home by 2.",
      reply:
        "Meet at 10 for coffee, browse two shops on the same block, then grab lunch at 11:45. Wrap up by 1 so everyone has an hour to get home.",
      followUp: "Write the group text",
      revised:
        "“Saturday girls’ day? Coffee at 10, a little shopping and lunch at 11:45. We’ll be heading home by 1. Who’s in?”",
    },
  ],
  [
    "a second opinion on a sale",
    {
      label: "Check a sale",
      prompt:
        "The same coat is $80 with 25% off and $9 shipping, or $65 with free shipping. Which deal wins?",
      reply:
        "The sale brings the coat down to $60, then shipping takes it to $69. The $65 coat wins by $4. I’d check that the lining and return terms match.",
      followUp: "The $65 coat is final sale",
      revised:
        "If you’re unsure of the fit, check whether the $69 store offers free returns. The extra $4 could be worth it for the chance to try it on.",
    },
  ],
  [
    "lake michigan salmon and bears football",
    {
      label: "Fish & kickoff",
      prompt:
        "Can I fit a Lake Michigan salmon trip in before a noon Bears game? I want to be home 30 minutes early.",
      reply:
        "Aim for 11:30 a.m. Central at home. Which port do you fish from, and how long do packing up and the drive take? I’d check the latest salmon report and marine advisories for that port.",
      followUp: "Allow 90 minutes from the dock",
      revised:
        "Be back at the dock by 10 a.m. Central. That leaves 90 minutes to pack up and get home, plus half an hour before kickoff. Budget the return to the dock separately.",
    },
  ],
  [
    "markets and the future of technology",
    {
      label: "Market week",
      prompt:
        "Show me a fictional market week in five numbers, then explain one everyday use of AI.",
      reply:
        "Sample week — S&P 500 +1%, Nasdaq +2%, Dow flat at 0%, small caps −1%, chip stocks +5%. Chips stood out. One use for that computing power? Predicting tomorrow’s busiest checkout hour.",
      followUp: "Use a hospital example",
      revised:
        "Imagine a hospital predicting a rush at check-in from appointment times and past arrivals. A manager could open a second desk early. To see if it helps, compare actual wait times on similar days.",
    },
  ],
  [
    "a personal reading list",
    {
      label: "Pick a read",
      prompt:
        "I love fishing. Pick a Great Lakes book with a good human story and something shorter to start with.",
      reply:
        "Try Dan Egan’s The Death and Life of the Great Lakes for the people behind the salmon fishery. Short on time? Start with the chapter about how salmon came to Lake Michigan.",
      followUp: "Give me a short story instead",
      revised:
        "Try Ernest Hemingway’s “Big Two-Hearted River.” It’s a Michigan trout trip told through the little rituals of setting up camp and getting a line in the water.",
    },
  ],
  [
    "a new kitchen experiment",
    {
      label: "Try a dish",
      prompt:
        "Give me a 30-minute Korean-inspired kitchen experiment for two. I have cooked rice and kimchi.",
      reply:
        "Fry 1 cup chopped kimchi in 1 tbsp oil for 3 minutes. Add 2 cups cooked rice and 2 tbsp kimchi juice. Heat through, press flat, then leave it alone for 2 minutes to crisp.",
      followUp: "Test what makes it crispy",
      revised:
        "Divide the rice between two halves of the pan. Keep stirring one half and press the other flat. After 2 minutes compare the bottoms. Steady contact with the hot pan helps a crust form.",
    },
  ],
  [
    "houston weekend adventures",
    {
      label: "Houston quest",
      prompt:
        "Plan a Houston Saturday for two under $40 each. Give us a challenge we can do without a reservation.",
      reply:
        "Try a snack showdown in Houston’s Chinatown. Each person gets $12 to pick one sweet and one savory snack. Swap picks, score them blind, and give the winner naming rights.",
      followUp: "Add a five-minute AI challenge",
      revised:
        "Give AI the same four snacks and ask it to invent a pairing. Each of you invents one too. Shuffle the three ideas, taste them and vote before revealing which one AI picked.",
    },
  ],
  [
    "chess, stocks and new tech",
    {
      label: "Spot a fork",
      prompt:
        "White has a king on e1 and a knight on d5. Black has a king on e8 and a queen on a8. White to move. Give me a hint before the answer.",
      reply:
        "Look for a knight check that also attacks the queen. Which square is a knight’s move from both e8 and a8?",
      followUp: "Show the move",
      revised:
        "Knight to c7, check! The knight attacks the king on e8 and the queen on a8. Once the king moves, the knight can take the queen.",
    },
  ],
  [
    "thrift finds and sale days",
    {
      label: "Thrift hunt",
      prompt:
        "Give me a thrift challenge under $20 for Bears game day. How do I know when to pass?",
      reply:
        "Hunt for a navy Bears crewneck with an orange logo. Check the cuffs for stretched elastic and the print for flaking. Walk away if the seams are twisting or the fabric feels brittle.",
      followUp: "I found a $16 one at 25% off",
      revised:
        "That’s $12 before tax. If the cuffs spring back and the print looks good, you’ve got $8 left in the budget for tax and maybe a matching beanie.",
    },
  ],
  [
    "cats and comedy",
    {
      label: "Cat headlines",
      prompt:
        "My cat has occupied the clean laundry basket for six hours. Write a mock political headline.",
      reply:
        "Satire — Local official refuses to vacate warm seat despite mounting pressure from household.",
      followUp: "Add a dry press statement",
      revised:
        "“The administration acknowledges the request for fresh towels. At this time, we believe the most responsible course of action is to sleep on it.”",
    },
  ],
  [
    "daily occupational therapy tips and quizzes",
    {
      label: "OT quiz",
      prompt: "Give me an occupational therapy tip and a practice question.",
      reply:
        "Start by asking what someone misses about an activity. Two people can miss the same hobby for completely different reasons.",
      quiz: {
        question:
          "Sam says, “I miss baking with my granddaughter.” What would you ask first?",
        options: [
          {
            text: "Which tools do you use?",
            feedback:
              "Tools might matter later. First, find out what Sam loves about baking together.",
          },
          {
            text: "What part do you miss most?",
            correct: true,
            feedback:
              "Exactly. Sam might miss teaching her a family recipe or just laughing together over the mixing bowl. That answer shapes the goal.",
          },
          {
            text: "Would a simpler recipe help?",
            feedback:
              "A simpler recipe assumes the recipe is the problem. Ask what Sam wants to get back to doing first.",
          },
        ],
      },
      followUp: "Try it in an OT interview",
      revised:
        "If someone asks why you’re drawn to OT, start with a daily activity you love. Explain what makes it meaningful to you, then describe how you’d learn what matters to someone else.",
    },
  ],
  [
    "daily nursing tips and quizzes",
    {
      label: "Nursing quiz",
      prompt: "Give me a nursing tip and one multiple-choice question.",
      reply:
        "When you explain a next step, put the responsibility on yourself. Try opening with “I want to make sure I explained that clearly.”",
      quiz: {
        question:
          "You’ve just explained how to book a follow-up visit. Which question uses teach-back?",
        options: [
          {
            text: "Does that all make sense?",
            feedback:
              "A yes can hide confusion. Try “How will you book the visit?” so you can hear the plan in their own words.",
          },
          {
            text: "How will you book the visit?",
            correct: true,
            feedback:
              "Exactly. Hearing the plan in their own words helps you spot anything you need to explain again.",
          },
          {
            text: "Would you like me to go over it again?",
            feedback:
              "That offers help, but you still don’t know what came across. Try “How will you book the visit?” and listen for any missing steps.",
          },
        ],
      },
      followUp: "Try it in an interview",
      revised:
        "If an interviewer asks how you check understanding, try “I ask the person to walk me through the next step in their own words. If I missed something, I explain it a different way and check again.”",
    },
  ],
  [
    "first nursing job prep",
    {
      label: "Interview prep",
      prompt:
        "Help me practice for my first nursing interview. Ask one question at a time.",
      reply:
        "Tell me about a time you got feedback during training and changed how you worked. What did you do differently the next day?",
      followUp: "Help me structure my answer",
      revised:
        "Try four sentences. “I was working on ___. My instructor suggested ___. The next day I tried ___. I knew it helped because ___.” Use your own experience and leave out patient details.",
    },
  ],
  [
    "college cheer scouting",
    {
      label: "Compare cheer",
      prompt:
        "I’m considering Minnesota and Western Kentucky for cheer. Help me compare them without picking a winner.",
      reply:
        "Make a column for each school. Start with game-day clips, then compare practice commitments and clinic dates on the official team pages. Track admissions and cheer tryouts separately.",
      followUp: "Make a game-day watchlist",
      revised:
        "Watch one home game clip from each team. Note who leads the crowd, how much time the squad spends on the sidelines and which traditions you’d love to join. Which felt more like you?",
    },
  ],
  [
    "cheer video ideas",
    {
      label: "Film a reel",
      prompt:
        "Plan a 15-second cheer video I can film solo on my phone with a bow and a game-day bag.",
      reply:
        "Start with “What’s in my game-day bag?” Film three five-second shots against a plain wall. Unzip the bag, pull out the bow, then cover the lens with it and cut to the finished look.",
      followUp: "Make it Bears themed",
      revised:
        "Open on a navy bag, swipe an orange bow across the lens, then cut to matching navy and orange gear. Caption it “Game face in 15 seconds. Bear Down.”",
    },
  ],
  [
    "getting school stuff over with",
    {
      label: "Start homework",
      prompt:
        "I have to compare two characters in a book and I’m stuck. Give me a five-minute start.",
      reply:
        "Set a five-minute timer. Write both names, pick one problem they face, then jot down how each reacts. Fragments are fine. You’re looking for one difference.",
      followUp: "Quiz me on my notes",
      revised:
        "Which character takes the bigger risk? Pick one line from the book that backs you up. Say why in your own words and you’ve got the start of a paragraph.",
    },
  ],
  [
    "cobol, jcl and sql code review",
    {
      label: "Decode COBOL",
      prompt:
        "This field is PIC S9(5)V99 COMP-3 and the raw hex is 12 34 56 7D. What’s the value?",
      reply:
        "It’s −12,345.67. Packed decimal fits two digits in each byte. The D at the end makes it negative, and the V puts the decimal point before the last two digits.",
      followUp: "Which Postgres type fits?",
      revised:
        "Use numeric(7,2). That’s seven digits with two after the decimal, and nothing gets rounded. Unpack the field before any EBCDIC to ASCII step, because translating those bytes as text would scramble the number.",
    },
  ],
  [
    "data analysis and migration checks",
    {
      label: "Find lost rows",
      prompt:
        "The source has 1,204,118 records. Postgres has 1,204,096 rows and the load log shows no errors. Where did 22 go?",
      reply:
        "Check for keys that became identical after conversion, like two that differed only in padding. If the load skips conflicts, the second one disappears without an error.",
      followUp: "Write the check",
      revised:
        "Run this on the staging table. SELECT trim(id), count(*) - 1 AS extra FROM staging GROUP BY 1 HAVING count(*) > 1. If the extras add up to 22, you’ve found them.",
    },
  ],
  [
    "cloud data tutor, ten minutes a week",
    {
      label: "Postgres quiz",
      prompt: "Give me a quick Postgres lesson and one question.",
      reply:
        "COPY beats a long run of INSERTs when you’re filling a new table. When you build the indexes matters too.",
      quiz: {
        question:
          "You’re bulk loading a new Postgres table that needs four indexes. What’s usually fastest?",
        options: [
          {
            text: "Create the indexes, then COPY",
            feedback:
              "That works, but every row has to update four indexes as it lands. Try loading the table first.",
          },
          {
            text: "COPY, then create the indexes",
            correct: true,
            feedback:
              "Exactly. Postgres builds each index once from the finished table. Run ANALYZE afterward so the query planner knows what’s in there.",
          },
          {
            text: "INSERT and commit each row",
            feedback:
              "Committing every row adds work a million times over. COPY loads them all in one command.",
          },
        ],
      },
      followUp: "Explain it to a client",
      revised:
        "“We load everything first, then build the indexes once. It’s like alphabetizing a bookshelf after all the books have arrived.”",
    },
  ],
])

export function personalGiftTask(job: string) {
  return tasks.get(
    job
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ")
      .replace(/[.!?]$/, "")
  )
}
