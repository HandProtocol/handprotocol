---
slug: what-it-is
title: What an AI chat assistant is, and is not
minutes: 2
checked: 2026-12-11
---
::: body
An **AI chat assistant** is an app you talk to by typing or speaking. You write a message, and it writes back.

How does it do that? It learned patterns from a huge amount of text. When you ask something, it builds an answer by predicting likely next words, a piece at a time. That is a simplification, but a useful one.

Three things follow from it:

- **It is not a search engine.** By default it answers from what it learned, and that learning stops at a cutoff date. Some assistants can also search the web. When they do, they usually show links. No links? Assume it is answering from memory.
- **It is not a person.** It can sound warm and sure of itself. It does not understand or feel the way a person does, and it does not know you.
- **It sounds just as sure when it is wrong.** Smooth writing is not proof. Later in this module you will learn how to check it.

What it is good at: drafting, explaining, rewording, summing up, and giving you ideas to react to. Think of a fast, tireless helper that needs you to steer it and to check its work.
:::
::: body simple
An AI chat assistant is an app you can write to. It writes back.

It learned from lots of writing. To answer you, it guesses which words should come next.

- It is not the same as searching the web. It answers from what it learned, unless it shows you links.
- It is not a person. It can sound kind and sure, but it does not know you.
- It can be wrong and still sound sure.

It is good for help with writing, explaining and ideas. You stay in charge.
:::
::: body advanced
Under the hood, the assistant runs a **large language model**: a program trained on a huge amount of text to judge which words are likely to come next. Your message is split into small pieces of words, called **tokens**, and the reply is built one token at a time, each picked from the likely options.

That one idea explains most of what you will see:

- **Answers vary.** Ask the same thing twice and you may get two different replies, because there is room in which likely word gets picked.
- **It has a cutoff.** What it learned stops at a date. Anything newer, it does not know, unless the app gives it a tool such as web search. Answers with links usually mean a search happened; still open the links.
- **It sees only this conversation.** Your messages so far, plus what it learned in training, are all it has. Some apps add a memory feature that carries notes between chats; check whether yours has one turned on.
- **Fluent is not the same as true.** It is built to produce text that reads well. Being correct is a separate thing, which is why checking matters.

"Predicting likely next words" is a simplification. These models build rich patterns, not a lookup table. But it is the right picture to steer by: clear input, careful checking.
:::
::: try
Open any AI chat assistant. Ask it: "In three short sentences, what are you, and what are you not good at?" Read the answer. Did it mention mistakes, or a date its knowledge stops at?
:::
::: try simple
1. Open an AI chat app on your phone.
2. Type: "What are you? Answer in two short sentences."
3. Read what it says.
:::
::: try advanced
Ask the same question twice in two new chats: "Give me three names for a neighborhood book swap." Compare the answers. Then ask: "What is the most recent event you know about, and how sure are you?" Notice how it talks about its own cutoff.
:::
::: check
Q: You ask an AI assistant a question and the answer has no links. What is the safest thing to assume?
- ( ) It searched the web and found the newest facts
- (x) It answered from patterns it learned, which may be out of date or wrong
- ( ) A person checked the answer before you saw it
Why: Without links, it is usually answering from what it learned in training, which stops at a date and can be wrong.
:::
::: sources
- [UK National Cyber Security Centre, large language models: what's the risk?](https://www.ncsc.gov.uk/blog-post/chatgpt-and-large-language-models-whats-the-risk)
- [Memorial University Libraries, generative AI guide](https://guides.library.mun.ca/ai)
- [Stony Brook University Libraries, generative AI guide](https://guides.library.stonybrook.edu/genai)
- [An AI provider's help center: does the assistant tell the truth?](https://help.openai.com/en/articles/8313428-does-chatgpt-tell-the-truth)
:::
