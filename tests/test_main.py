import os
import unittest
from unittest import mock

TWITTER_VARS = (
    "TWITTER_API_KEY",
    "TWITTER_API_SECRET",
    "TWITTER_ACCESS_TOKEN",
    "TWITTER_ACCESS_TOKEN_SECRET",
)


class BotConstructionTest(unittest.TestCase):
    def test_bot_builds_without_twitter_credentials(self):
        """Dry runs (the only thing the Actions jobs do) get no Twitter secrets."""
        from src import main

        with mock.patch.dict(os.environ, {}, clear=False):
            for name in TWITTER_VARS:
                os.environ.pop(name, None)
            with mock.patch.object(main, "TwitterPoster") as poster:
                bot = main.SusSweatShopBot()
                poster.assert_not_called()
                bot.twitter
                poster.assert_called_once_with()


if __name__ == "__main__":
    unittest.main()
