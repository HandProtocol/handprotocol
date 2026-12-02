# Water loops

The film's camera and architecture never stop moving, so most rest states cannot loop.
Where a stretch can be steadied (so far only the waterworks, 5.5 to 7.9 s), these two
scripts cut a loop in which the stone is the held frame and only the water plays.

Needs Python with numpy and opencv-python-headless, plus ffmpeg.

    python stabilise.py media-src/infinite-flow-32s.mp4 5.5 7.9 6.5 service2   # from, to, held frame, name
    python make-loop.py service2 24 14 src/flow/media/loops/service.mp4        # index of held frame, dissolve frames

`stabilise.py` prints how much each frame still differs from the held frame. Under about 6
is usable; the other scenes score 10 to 20 because the building itself is changing.
