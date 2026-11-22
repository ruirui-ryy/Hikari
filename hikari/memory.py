import threading

from .notes import NoteStore
from .note_writing import NoteWriting


class Memory:
    def __init__(self, cfg, db, library):
        self.cfg = cfg
        self.lock = threading.RLock()
        self.notes = NoteStore(cfg, db, library, self.lock)
        self.writing = NoteWriting(self.notes)
