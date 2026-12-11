"""
The hand-picked groups at the start of the free channel list, in the order shown on the TV.
Edit freely, then run:  python tools\\tag_channels.py --no-probe   (rebuilds free/free-tv.m3u in seconds)

Each entry is a channel name as it appears in free/working.m3u, without the "(1080p)"-style label.
A list of names means "any of these feeds": the best working one (resolution, then bitrate) is used.
Names that aren't in the working list are skipped and reported, so dead feeds don't break the build.
"""

# Top groups that also take in every working channel of these countries (picks first, then the rest),
# shown as one plain group ("Croatian", not "Top · Croatian"); the country groups themselves go away.
# Channels a merged country lists that aren't in an ex-Yu language: they go to their language's country group.
MERGE_MOVE = {
    "TV Panon": "Hungary", "RTV 2": "Hungary",
    "TV Teuta": "Albania", "TopEstrada TV": "Albania", "TV Arta": "Albania", "ZICO TV": "Albania",
}

MERGE = {
    "Croatian": ["Croatia"],
    "Regional": ["Serbia", "Bosnia and Herzegovina", "Montenegro", "North Macedonia", "Slovenia"],
}

CURATED = [
    # Each list runs from most to least watched (international reach, weighted to a viewer in Croatia).
    # Single-show channels don't go here but in SHOWS below.
    ("Croatian", [
        "HRT 1 HD", "HRT 2 HD", "N1 Hrvatska", "HRT 3 HD", "HRT 4 HD",
    ]),
    ("Regional", [
        "RTS Svet", "Nova (Serbia)", "N1 Bosna i Hercegovina", "TV SLO 1 HD", "Kurir TV", "RTS 2", "TVCG MNE",
        "TV SLO 2 HD", "Newsmax Balkans",
    ]),
    ("News", [
        "CNN International", "BBC News", "Sky News", "Al Jazeera English", "ABC News Live 1", "NBC News NOW",
        "CBS News 24/7", "LiveNOW from FOX", ["Euronews English HD", "Euronews English"], "DW English",
        "France 24 English", "BBC News North America", "TODAY All Day", "Scripps News", "Newsmax TV", "GB News",
        "CBC News Network", "Global News", ["Reuters TV", "Reuters"], "CNA International", ["NHK World-Japan HD", "NHK World-Japan"],
        "NDTV 24x7", "TRT World", "i24NEWS English World", "Al Arabiya English", "Arirang TV",
        "TVP World", "CGTN", "Africanews English", "CNN Originals", "USA TODAY", "CNN Headlines", "CBS News New York",
    ]),
    ("Business", [
        ["Bloomberg TV +", "Bloomberg TV"], "CNBC UK", "CNBC Asia HD", "CNBC Europe", "Bloomberg TV Europe",
        "Yahoo! Finance", ["Bloomberg Originals SD", "Bloomberg Originals"], "Schwab Network",
    ]),
    ("Kino", [
        "HBO Asia", "Cinemax (United States) West", "Starz West", "Paramount Network (United States)", "IFC",
        "Cinemax Asia", "SYFY", ["AXN CEE Romania HD", "AXN CEE"], "Sony Movies (United States)",
        "Hallmark Movies & More", "Hallmark Mystery", "Universal Cinema", "Warner TV Asia", "FILMBOX+ Hits Adria",
        "Cinemax Classics", "AXN Crime", "AMC Thrillers", "Viasat Kino (Romania)",
        ["MovieSphere UK", "MovieSphere AU", "MovieSphere Gold WFXT"], "FILMBOX+ Festival HD",
        "Scares by Shudder", "Universal Movies", "Universal Action", "Universal Crime", "Miramax Movies", "Shout! Movies",
    ]),
    ("Series & Entertainment", [
        "BBC One", "Channel 4 (United Kingdom)", "Comedy Central (United States)", "MTV (United States)", "E! East",
        "BBC Two HD", ["ION TV", "ION", "ION Television"], "We TV", ["Entertainment Tonight", "ET"], "Starz Comedy", "Stories by AMC", "BBC Drama US",
        "Fuse", "Buzzr", "Inside Edition", "TMZ", "BBC Drama Classics", "BritBox Mysteries", "Acorn TV Mysteries",
        "KOCOWA K-Drama", "Rakuten Viki",
    ]),
    ("Documentary", [
        "Discovery Channel (United States)", "National Geographic (Romania) HD", "History Asia",
        "Animal Planet (United States)", "Smithsonian Channel Selects", "Crime + Investigation (United States)",
        "Court TV", "Reelz", "Law & Crime", "History Hit", "Love Nature 4K", "WildEarth",
        "CGTN Documentary", "Curiosity NOW EN", "Documentary+", "DocuBox", "Autentic History", "Wonder", "WaterBear",
        "CNA Originals", "BBC Earth", "PBS Nature", ["Modern Marvels by History", "Modern Marvels Presented by History"],
        "MagellanTV Wildest",
    ]),
    ("Sport", [
        "ESPN (United States) HD", "Fox Sports 1", "beIN Sports English 1", "Eurosport 1 UK", "Arena Sport 1",
        "ESPN 2 HD", "Eurosport 2 UK", "NBA TV", "NFL Channel", "MLB", "NHL Network", "ESPNU HD", "Tennis Channel",
        "NBC Sports NOW", "CBS Sports Golazo Network", "DAZN Combat", "Eleven Sports 1", ["beIN SPORTS XTRA", "Bein Sports Xtra"],
        ["Red Bull TV UK", "Red Bull TV", "Red Bull TV US"], "FIFA+", "FIFA+ Women", "PGA Tour", "talkSPORT",
        ["Pluto TV Snooker 900 (United States)", "Pluto TV Snooker 900 (Sweden)", "Pluto TV Snooker 900 (Sweden) DK"],
        "ESPN8: The Ocho", "Stadium", "Tennis Channel 2", "Real Madrid TV English", "FloHockey", "FloRacing",
        "RACER International", "ACC Digital Network", "Eurovision Sport", "Rally TV", "World Poker Tour", "FITE 24/7",
        "World Billiards", "Gametoon", "FUEL TV", ["Monster Jam", "Monster Jam – Pluto TV"], "Strongman Champions League",
        "Cricket Gold", "Swerve Combat", "UFC", "HBO Boxing", "X Games TV", "World Surf League", "GLORY Kickboxing",
        "TNA Wrestling", "GOLFPASS", "Sports Illustrated TV",
    ]),
    ("Kids", [
        "Disney Channel (United States)", "Cartoon Network Asia HD", ["Nickelodeon Pluto TV", "Nickelodeon Global"],
        ["Nick Jr. Pluto TV", "Nick Jr. Pluto TV CA"], "Boomerang (United States)", "Cartoonito Asia HD",
        "PBS Kids", "Nicktoons (United States)", "ABC Kids", "MeTV Toons", "Moonbug Kids", "Lego Channel", "ducktv HD", "Sensical Jr.", "Super Simple Songs", "Rainbow Rangers",
    ]),
    ("Anime", [
        "Crunchyroll", "Anime x HIDIVE", "Pluto TV Anime", "RetroCrush", "Pluto TV Anime Movies", ["Toonami Aftermath", "Toonami Aftermath West"],
    ]),
    ("Music", [
        "MTV Live", "VH1", "Yo! MTV", "MTV Biggest Pop", "CMT", "Vevo Pop", "Trace Urban", "Trace UK",
        "Stingray iConcerts HD", "Qello Concerts by Stingray", "Stingray Classica", "MTV Classic CA",
        "Stingray Classic Rock", "Stingray Smooth Jazz", "Stingray Hot Country", "Now 80s", "Now 90s", "Now 70s", "iHeart90s", "iHeartCountry",
        "Stingray Greatest Hits", "Xite Hits", "VEEPS Concert Pass",
    ]),
    ("Lifestyle", [
        "Food Network (United States)", "HGTV Asia", "OWN", "Cooking Channel",
        "Discovery Turbo (United States)", "Destination America", "HGTV (New Zealand)", ["Tastemade", "Tastemade Food & More"],
        "FashionTV Paris L'Original", "bon appetit", "The Jamie Oliver Channel", "Outdoor Channel HD", 
        "Motorvision", "Tastemade Travel", "Tasty", "PBS Food", "BBC Home & Garden", "Travel XP", "MeatEater",
    ]),
]

# Single-show channels ("24/7" marathons of one series), by genre; the list sorts each genre A-Z. The app folds them
# into one "24/7 Shows" folder (group-title "24/7 · <genre>"); a list means "any of these feeds", as above.
SHOWS = [
    ("Comedy", [
        ["South Park", "South Park Armageddon", "South Park Rockin' Out", "South Park: Cartman Collection", "South Park: Into the Stars", "South Park: Kenny Collection", "South Park: Kyle Collection", "South Park: Stan Collection", "South Park: Welcome to Canada!", "South Park: Butters Collection (Sweden)"],
        ["Cheers", "Cheers + Frasier", "Frasier"], "The Daily Show", ["I Love Lucy", "I Love Lucy CA"],
        ["Happy Days", "Happy Days CA"], "Married with Children", ["Three's Company", "Three's Company CA"],
        "SNL Vault", "Chappelle's Show", "Beavis and Butt-Head", "Key & Peele",
        ["Sabrina The Teenage Witch", "Sabrina the Teenage Witch"], "Everybody Hates Chris", "Broad City",
        "Reno 911", ["MST3K", "Mystery Science Theater 3000"], "Tosh.0", ["Ridiculousness", "MTV Ridiculousness CA"], ["AFV", "America's Funniest Home Videos"], "Wild 'N Out",
        "The Nanny", "The Love Boat", "Family Ties", "Portlandia", "The Graham Norton Show", "The Conners", "Three Stooges+", "Mr. Bean Live Action", "Just for Laughs Gags",
        "The Dick Van Dyke Show", "ALF", "Saved by the Bell",
        "Becker (Sweden)", "Caroline in the City", "House of Lies", "RiffTrax",
    ]),
    ("Crime & Drama", [
        "NCIS CA", "NCIS: Los Angeles", ["CSI", "CSI: Crime Scene Investigation"], "CSI: Miami", "CSI: NY",
        "Baywatch", "Beverly Hills 90210", "Blue Bloods", "Midsomer Murders", "Dynasty", "7th Heaven", "Degrassi",
        "The L Word", ["Perry Mason", "Perry Mason CA"], ["Matlock", "Matlock CA"], "Nash Bridges", "Bull", "JAG",
        "Doc Martin", ["Heartland", "Heartland Web"], "Scorpion", "Cagney & Lacey", "Highway to Heaven",
        "Nashville CA", "Medium (Sweden)", "Law & Order", "Silent Witness & New Tricks", "The Bold and the Beautiful",
        "Dawson's Creek & Party of Five",
    ]),
    ("Sci-Fi & Adventure", [
        "Star Trek: The Original Series (Sweden)", "Star Trek: The Next Generation", "The Walking Dead Universe",
        ["The Twilight Zone", "Pluto TV The Twilight Zone"], "Battlestar Galactica", ["Doctor Who Classic", "Classic Doctor Who"],
        ["Mission Impossible", "Mission Impossible CA"], "Star Trek: Deep Space Nine", "Star Trek: Voyager",
        "Star Trek US", "Farscape", "Xena Warrior Princess", ["Alien Nation", "Alien Nation by DUST"], "Universal Monsters",
    ]),
    ("True Crime & Mystery", [
        "Dateline 24/7", ["48 Hours", "48 Hours CA"], ["Unsolved Mysteries", "Unsolved Mysteries UK"], "Cops",
        "Deadly Women", ["The New Detectives", "The New Detectives CA"], ["FBI Files", "The FBI Files"], "Unidentified", "The First 48 by A&E",
        "A&E Live PD Greatest Shifts", "On Patrol: Live Channel", "Oxygen True Crime Archives", "Ancient Aliens",
    ]),
    ("Reality", [
        ["The Judge Judy Channel", "The Judge Judy Channel CA", "Judge Judy (Sweden)"],
        "Big Brother", ["Jersey Shore", "Jersey Shore Family Vacation", "MTV Jersey Shore"],
        ["America's Next Top Model", "America's Next Top Model CA"], "Teen Mom", "Love & Hip Hop",
        ["Pluto TV Storage Wars", "Storage Wars by A&E"], "Bondi Rescue", ["Bar Rescue", "Bar Rescue CA"], "Undercover Boss Global",
        "Hot Bench", "MTV The Hills", "MTV Ex On The Beach", "MTV Catfish", "Britain's Next Top Model",
        ["Geordie Shore (Germany) GB", "Geordie Shore (Sweden)"],
        ["Dallas Cowboys Cheerleaders", "DCC", "DCC: Making the Team"], "Are You The One?",
        ["Auction Hunters (Germany) GB", "Auction Hunters (Sweden)"],
        "E! Keeping Up", "Real Housewives Vault", "Dance Moms", "The Osbournes",
        ["Ice Road Truckers", "Ice Road Truckers by History"], "Ax Men", "Dog Whisperer",
    ]),
    ("Competition & Game Shows", [
        ["The Price Is Right", "The Price Is Right: The Barker Era", "The Price Is Right CA"], "Deal or No Deal",
        "The Amazing Race", "American Ninja Warrior", ["Gordon Ramsay's Hell's Kitchen", "Hell's Kitchen"], "Fear Factor",
        ["Pluto TV Wipeout", "Wipeout Xtra", "Wipeout Extra"], ["The Challenge", "The Challenge CA"], "Iron Chef",
        ["Ink Master", "Ink Master CA"],
        "Family Feud", ["Family Feud Classic", "Classic Family Feud"], "America's Got Talent", "Master Chef UK",
        "The Great British Baking Channel", "The Biggest Loser",
    ]),
    ("Hobbies & Lifestyle", [
        "The Bob Ross Channel", "Anthony Bourdain: Parts Unknown", ["Antiques Roadshow UK", "PBS Antiques Roadshow"],
        "This Old House", "America's Test Kitchen", ["Homes Under Hammer", "Homes under the Hammer"],
        ["Top Gear", "BBC Top Gear"], "The Repair Shop", "Property Brothers",
        ["Gardening with Monty Don", "Garden with Monty Don"], "Bargain Hunt",
    ]),
    ("Westerns & Classics", [
        "Gunsmoke", ["Bonanza", "Bonanza CA"], ["The Andy Griffith Show", "The Andy Griffith Show CA"],
        ["Beverly Hillbillies", "The Beverly Hillbillies"], "The Carol Burnett Show", "Johnny Carson TV",
        "Hogan's Heroes", "The Addams Family", ["Rawhide", "Rawhide CA"], "The Wild Wild West", "The Rifleman", "Little House on the Prairie", "The Virginian",
        "The Lone Ranger", "Lassie", "Leave It to Beaver", "Universal Westerns",
    ]),
    ("Kids", [
        "SpongeBob SquarePants", "Peppa Pig", "Tom And Jerry", "Teletubbies",
        ["Avatar (Sweden)"], "iCarly SD", "Baby Shark TV", "Garfield and Friends",
        ["Totally Turtles", "Totally Turtles CA"], "Smurf TV", "Dora TV", "MrBeast", "Sonic the Hedgehog",
        "Strawberry Shortcake", "Hot Wheels Action",
    ]),
    ("Anime", [
        "One Piece", "Yu-Gi-Oh!", "Naruto", "Beyblade",
    ]),
]


# Guide entries chosen by hand, when automatic matching (tools/epg_match.py) misses or picks a poor one.
# "channel name as in the list": "country file:guide channel id" (see free/epg-channels.json for ids).
EPG_ALIAS = {
    # One worldwide feed, also listed in the Croatian guide (which the TV loads anyway for HRT).
    "CNN International": "hr:CNNEurope.hr",
    # epg.pw US names that differ from the list's.
    "E! East": "pw-us:464832",                                  # E! Entertainment Television HD
    "MTV (United States)": "pw-us:465080",                      # MTV - Music Television HD (East)
    "Fox Sports 1": "pw-us:465291",                             # FS1 Fox Sports 1 HD
    "Crime + Investigation (United States)": "pw-us:465040",    # Crime and Investigation Network HD
    "Sony Movies (United States)": "pw-us:464943",              # Sony Movie Channel HD
    "ABC News Live 1": "pw-us:465150",                          # ABC News Live
}
