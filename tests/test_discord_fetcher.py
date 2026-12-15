import json
import os
import tempfile
import unittest
from unittest.mock import patch

from src.discord_fetcher import DiscordFetcher


class DiscordFetcherPostedPicksTest(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.posted_file = os.path.join(self.temp_dir.name, "posted_picks.json")
        self.path_patch = patch("src.discord_fetcher.POSTED_PICKS_FILE", self.posted_file)
        self.path_patch.start()
        self.fetcher = DiscordFetcher()

    def tearDown(self):
        self.path_patch.stop()
        self.temp_dir.cleanup()

    def read_ids(self):
        with open(self.posted_file, "r") as posted_file:
            return json.load(posted_file)["posted_ids"]

    def test_mark_as_posted_preserves_order_and_deduplicates(self):
        with open(self.posted_file, "w") as posted_file:
            json.dump({"posted_ids": ["first", "second", "first"]}, posted_file)

        self.fetcher.mark_as_posted("first")

        self.assertEqual(self.read_ids(), ["second", "first"])

    def test_mark_as_posted_keeps_100_most_recent_ids(self):
        original_ids = [f"pick-{index}" for index in range(105)]
        with open(self.posted_file, "w") as posted_file:
            json.dump({"posted_ids": original_ids}, posted_file)

        self.fetcher.mark_as_posted("newest")

        self.assertEqual(self.read_ids(), original_ids[6:] + ["newest"])
        self.assertEqual(len(self.read_ids()), 100)

    def test_loads_legacy_top_level_list(self):
        with open(self.posted_file, "w") as posted_file:
            json.dump(["legacy-1", "legacy-2"], posted_file)

        self.fetcher.mark_as_posted("current")

        self.assertEqual(self.read_ids(), ["legacy-1", "legacy-2", "current"])


if __name__ == "__main__":
    unittest.main()
