# The cleaned match. Each topic: theme, SEP entry ids (first that exists is used), and what it looks like in a story.
# Only topics a film can be about are here, so lookalike words ("Abduction", "Infinity", "Cloning" for look-alikes) cannot win.
T='''
Love & friendship|love|Two people fall in love and have to decide what they owe each other.
Love & friendship|friendship|Friends stick together, fall out and make up; the value of friendship.
Love & friendship|marriage|A couple prepares for a wedding, struggles in their marriage, or gets divorced.
Love & friendship|sex-sexuality|Sexual desire, affairs, seduction and first sexual experiences.
Love & friendship|homosexuality|A gay or lesbian character comes out or falls in love despite disapproval.
Love & friendship|jealousy,envy|Jealousy or envy of a rival drives someone to sabotage them.
Family & upbringing|parenthood|A parent tries to raise, protect or reconnect with their child.
Family & upbringing|childhood,children|A child grows up, learns about the world and comes of age.
Family & upbringing|special-obligations|Siblings and relatives reunite and face what family members owe each other.
Family & upbringing|ethics-pregnancy,pregnancy,feminism-pregnancy|An unplanned pregnancy, childbirth, adoption or surrogacy.
Family & upbringing|education-philosophy|A teacher changes students' lives; school and learning.
Self & identity|identity-personal|Someone swaps bodies, is duplicated, or wonders if they are still the same person.
Self & identity|memory|Someone loses their memory or tries to recover or erase the past.
Self & identity|self-deception|Someone lives in denial and deceives themselves about who they are.
Self & identity|mental-disorder,mental-illness|Mental illness, delusion, obsession or multiple personalities.
Self & identity|transformative-experience|A person is transformed by an experience into someone new; a makeover or reinvention of the self.
Self & identity|personal-autonomy|Someone breaks away from others' expectations to choose their own life.
Self & identity|addiction,weakness-will|Addiction to drugs or alcohol and the struggle to recover.
Freedom & fate|fatalism|A prophecy or fate that characters try to escape; destiny cannot be avoided.
Freedom & fate|freewill|Characters learn their choices are controlled and fight for free will.
Freedom & fate|time-travel|Characters travel through time or relive the same day and try to change the past.
Freedom & fate|moral-luck,justice-bad-luck|Chance, accident and luck change people's lives.
Freedom & fate|possible-worlds,modality-varieties|Parallel universes, alternate realities and lives that might have been.
Death & meaning|death|A dying person or someone facing terminal illness confronts mortality.
Death & meaning|life-meaning|Someone searches for purpose and meaning in their life.
Death & meaning|afterlife|Ghosts, spirits and the dead return; life after death.
Death & meaning|suicide|Suicide or the wish to die.
Death & meaning|euthanasia-voluntary|A patient asks for help to die; whether to end a suffering person's life.
Evil & faith|evil|Why God allows innocent people to suffer; faith tested by tragedy.
Evil & faith|concept-evil|A purely evil killer or monster torments victims.
Evil & faith|faith|A believer finds, loses or keeps religious faith; prayer, church, priest.
Evil & faith|heaven-hell|Demons, the devil, possession, exorcism, hell and damnation.
Evil & faith|miracles|A miracle or divine intervention; the life of Jesus or a saint.
Justice & punishment|justice-retributive|Someone takes revenge on the people who wronged or killed their loved ones.
Justice & punishment|legal-punishment|Prison, execution and whether punishment is deserved.
Justice & punishment|legal-probabilism,evidence-legal,law-evidence|A detective investigates a murder or a trial weighs the evidence; a wrongly accused person.
Justice & punishment|forgiveness|Someone seeks or grants forgiveness and redemption for past wrongs.
Justice & punishment|criminal-law|Criminals, gangsters, police and organised crime.
War & violence|war|Soldiers fight in a war; battle, invasion and the cost of war.
War & violence|terrorism|Terrorists plan an attack, take hostages or plant bombs.
War & violence|torture|Captives are tortured.
War & violence|self-defense|Someone under attack must kill to survive and protect others.
War & violence|pacifism|A person refuses to fight or tries to make peace between enemies.
War & violence|dirty-hands|An agent or leader does wrong for the greater good; espionage and political killing.
Power & oppression|race|Racism, segregation and being Black in America.
Power & oppression|slavery,cugoano,critical-philosophy-race|Slavery and the struggle of enslaved people for freedom.
Power & oppression|feminist-power,feminism-power|Women resist sexism, abuse and male control.
Power & oppression|colonialism|Colonisers invade and take the land of a native people.
Power & oppression|revolution|Rebels rise up to overthrow a tyrant or unjust regime.
Power & oppression|civil-disobedience|Activists protest and break unjust laws for civil rights.
Power & oppression|democracy|An election, a president, a campaign and political power.
Power & oppression|class,feminism-class|Rich and poor; class difference, servants and social climbing.
Power & oppression|immigration|Immigrants and refugees cross borders and try to belong.
Virtue & duty|supererogation|A hero sacrifices themselves to save everyone.
Virtue & duty|loyalty|Loyalty and betrayal within a team, gang or army.
Virtue & duty|integrity|Someone stands up for what is right at great personal cost.
Virtue & duty|moral-character|A selfish person learns to be good; moral growth.
Virtue & duty|sport|An athlete or team trains, competes and wins the big game.
Virtue & duty|power-responsibility,moral-responsibility|A person gains superpowers and must learn to use them responsibly.
Truth & deception|lying-definition|Someone pretends to be another person or keeps up a lie until it is exposed.
Truth & deception|ethics-manipulation|A con artist, thief or manipulator tricks people; a heist.
Truth & deception|skepticism|Characters discover that their reality is an illusion or simulation.
Truth & deception|dreams-dreaming|Dreams and nightmares blur with reality.
Truth & deception|ethics-journalism,journalism,freedom-speech|Journalists or whistleblowers uncover a cover-up or conspiracy.
Truth & deception|scientific-discovery|A scientist or explorer makes a discovery or solves a hard problem.
Mind & machine|artificial-intelligence|Robots, androids or an artificial intelligence become conscious or turn on humans.
Mind & machine|ethics-ai|Advanced technology or surveillance threatens humanity.
Mind & machine|cloning,enhancement,human-enhancement|Genetic experiments create clones, mutants or enhanced humans.
Mind & machine|other-minds|Humans meet aliens and try to understand alien minds.
Absurd & authentic|existentialism|A lonely, alienated person faces emptiness and the absurdity of life.
Absurd & authentic|authenticity|Someone chooses between fitting in and being true to themselves.
Absurd & authentic|alienation|A bored, disaffected worker or drifter feels cut off from society.
Absurd & authentic|humor|Outrageous pranks, parody and crude jokes.
Absurd & authentic|creativity|An artist, musician or writer struggles to create and perform.
Nature & animals|moral-animal|People and animals; animals are hunted, rescued or mistreated.
Nature & animals|cognition-animal,consciousness-animal|Talking animals go on an adventure.
Nature & animals|ethics-environmental|Nature, wilderness and protecting the environment.
Nature & animals|climate-science,justice-climate,climate-justice|A natural disaster threatens the world.
Nature & animals|wilderness,nature-of-nature,environmental-aesthetics|People struggle to survive in the wild against the sea, cold or predators.
Happiness & good life|happiness|Someone learns what really makes them happy.
Happiness & good life|hedonism|Wild partying, drinking, and the pursuit of pleasure.
Happiness & good life|well-being|Someone rebuilds a good life after a setback; starting over.
Happiness & good life|love-of-life,epicurus|Friends on a holiday or road trip enjoy life's simple pleasures; food and travel.
Happiness & good life|dance|Dancers and singers compete and find joy in music and dance.
Money & markets|markets|Traders, bankers and businessmen chase profit.
Money & markets|money-finance|People in debt or suddenly rich are corrupted by greed for money.
Money & markets|exploitation|A company exploits workers or consumers.
Money & markets|ethics-business|Corporate wrongdoing, a rising company and its ruthless boss.
Money & markets|work-labor|Workers at their jobs; office life, losing or finding a job.
Money & markets|property,intellectual-property|A fight over a house, land, inheritance or a stolen treasure.
'''
TOPICS=[(a,b.split(','),c) for a,b,c in (l.split('|') for l in T.strip().split('\n'))]
