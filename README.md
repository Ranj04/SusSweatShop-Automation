# SUSSWEATSHOP Automation

This repo has two parts:

1. **Discord bot** (`discord-bot/`, TypeScript): runs the SUSSWEATSHOP Discord server (onboarding, prompts, polls, sweat threads, leaderboards, bet tracking and recaps, Whop Premium roles) and **is the only thing that posts to Twitter**. When a message with both a link and an image is posted in the free picks channel, it tweets it. It is deployed on Railway. See [`discord-bot/README.md`](discord-bot/README.md).
2. **Python poster** (`src/`, `config/`): fetches picks from a Discord channel, writes tweet text with Google Gemini, and can post to Twitter. Its GitHub Actions workflows no longer run on a schedule and no longer post: they are manual **dry runs** that preview what it would tweet.

## Python poster features

- Fetches picks from a Discord channel
- Reads betting slip screenshots and writes tweet text with Google Gemini (`gemini-2.5-flash`, via the `google-genai` SDK), with built-in fallback text when Gemini is unavailable
- Attaches relevant player/team images
- Daily recap (`--recap`) and end-of-day summary (`--daily-summary`) modes
- Skips picks it has already posted (the last 100 IDs, kept in order in `posted_picks.json`)

## GitHub Actions

| Workflow | Trigger | What it does |
|----------|---------|--------------|
| `ci.yml` | push to `main`, pull requests | Discord bot: lint, build, test. Python: install, compile, unit tests |
| `post-tweets.yml` | manual only | `python -m src.main --max-posts N --dry-run` (preview, never posts) |
| `daily-recap.yml` | manual only | `python -m src.main --recap --dry-run` (preview, never posts) |

The preview workflows receive no Twitter credentials, so they cannot post. They use these repository secrets:

| Secret Name | Used by |
|-------------|---------|
| `DISCORD_BOT_TOKEN` | both previews |
| `GEMINI_API_KEY` | both previews |
| `ODDS_API_KEY` | recap preview (optional) |

### API keys for running the poster yourself

#### Twitter API
1. Go to [Twitter Developer Portal](https://developer.twitter.com/en/portal/dashboard)
2. Create a new project/app
3. Enable "Read and Write" permissions
4. Generate Access Token and Secret
5. You need: `API_KEY`, `API_SECRET`, `ACCESS_TOKEN`, `ACCESS_TOKEN_SECRET`

#### Discord Bot
1. Go to [Discord Developer Portal](https://discord.com/developers/applications)
2. Create a new application
3. Go to "Bot" tab and create a bot
4. Enable "Message Content Intent" under Privileged Gateway Intents
5. Copy the bot token
6. Invite bot to your server with "Read Message History" permission
   - Use this URL format: `https://discord.com/api/oauth2/authorize?client_id=YOUR_APP_ID&permissions=65536&scope=bot`

#### Google Gemini API
1. Go to [Google AI Studio](https://makersuite.google.com/app/apikey)
2. Create an API key
3. Free tier includes 60 requests/minute

## Local Development

### Prerequisites
- Python 3.11+ (CI uses 3.11)
- pip

### Installation

```bash
# Clone the repo
git clone https://github.com/YOUR_USERNAME/SusSweatShop-Automation.git
cd SusSweatShop-Automation

# Create virtual environment
python -m venv .venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate

# Install dependencies
pip install -r requirements.txt

# Copy environment file
cp .env.example .env
# Edit .env with your API keys
```

### Running Locally

```bash
# Verify all credentials work
python -m src.main --verify-only

# Dry run (doesn't actually post)
python -m src.main --dry-run

# Post 1 pick
python -m src.main --max-posts 1

# Post 2 picks
python -m src.main --max-posts 2

# Daily recap / end-of-day summary (add --dry-run to preview)
python -m src.main --recap
python -m src.main --daily-summary

# Run the unit tests
python -m unittest discover -s tests -v
```

Posting for real from here duplicates the Discord bot's tweets. Use `--dry-run` unless you mean to post.

## Project Structure

```
SusSweatShop-Automation/
├── .github/
│   ├── workflows/
│   │   ├── ci.yml             # Lint, build and test both parts
│   │   ├── post-tweets.yml    # Manual dry-run preview of pick tweets
│   │   └── daily-recap.yml    # Manual dry-run preview of the recap
│   └── dependabot.yml
├── discord-bot/               # TypeScript Discord bot (see its README)
├── src/
│   ├── discord_fetcher.py     # Fetches picks from Discord
│   ├── ai_writer.py           # Generates write-ups with Gemini
│   ├── image_fetcher.py       # Gets stock images
│   ├── twitter_poster.py      # Posts to Twitter
│   ├── recap_generator.py     # Daily recap
│   ├── daily_summary.py       # End-of-day summary
│   ├── props_fetcher.py       # Player props (The Odds API)
│   ├── sports_results.py      # Game results
│   └── main.py                # Orchestrates everything
├── config/
│   └── settings.py            # Configuration
├── tests/                     # Python unit tests
├── requirements.txt           # Python dependencies (pinned)
├── .env.example              # Example environment variables
└── README.md                 # This file
```

## How It Works

1. **Discord Fetcher** pulls recent messages from your picks channel
2. **AI Writer** sends picks to Gemini AI to generate analysis
3. **Image Fetcher** finds relevant player/team images
4. **Twitter Poster** combines everything and posts to Twitter
5. **Main Orchestrator** coordinates all components

## Customization

### Change Discord Channel
Edit `config/settings.py`:
```python
DISCORD_CHANNEL_ID = 1458326660515627243  # Picks channel
```

### Modify AI Prompt
Edit `GEMINI_PROMPT_TEMPLATE` in `config/settings.py` to change the analysis style.

### Add More Hashtags
Edit `HASHTAGS` dictionary in `config/settings.py`.

## Manual Trigger

You can manually run a preview:
1. Go to Actions tab
2. Select "Preview Picks Tweets (dry run)" or "Preview Daily Recap Tweet (dry run)"
3. Click "Run workflow"
4. Optionally set the number of picks to preview

## Troubleshooting

### "No new picks found"
- Ensure your Discord bot is in the server
- Check that the channel ID is correct
- Verify the bot has "Read Message History" permission

### Twitter API errors
- Ensure you have "Read and Write" permissions
- Regenerate your access tokens if needed
- Check rate limits (Twitter allows 50 tweets/24h)

### Gemini API errors
- Verify your API key is valid
- Check you haven't exceeded rate limits
- The free tier allows 60 requests/minute

## Contributing

Pull requests welcome! For major changes, please open an issue first.

## License

MIT

---

Built for the SUSSWEATSHOP community
Join us: [discord.gg/ZNwbqrCGqN](https://discord.gg/ZNwbqrCGqN)
