# LLM-MCA

Project page for **Leveraging Large Language Models for Effective and Explainable Multi-Agent Credit Assignment** (AAMAS 2025), by Kartik Nagpal, Dayi Dong, Jean-Baptiste Bouvier and Negar Mehr.

[Project page](https://iconlab.negarmehr.com/LLM-MCA/) · [Paper](https://arxiv.org/abs/2502.16863) · [Poster](docs/static/pdfs/LLM-MCA-AAMAS2025-poster.pdf) · [Interactive animation](https://iconlab.negarmehr.com/LLM-MCA/animation/)

[![A frame of the LLM-MCA animation](docs/static/images/LLMMCA-Animation-poster.png)](https://iconlab.negarmehr.com/LLM-MCA/animation/)

When a team of agents shares one reward, how much credit does each agent deserve? **LLM-MCA** uses a centralized LLM critic to split the team reward into individual credit, with an explanation, and trains each agent's policy on it. **LLM-TACA** extends the critic to assign tasks as well. The LLM is only needed during training; the trained policies run decentralized.

## Citation

```bibtex
@inproceedings{nagpal2024llmca,
  title={Leveraging Large Language Models for Effective and Explainable Multi-Agent Credit Assignment},
  author={Nagpal, Kartik and Dong, Dayi and Bouvier, Jean-Baptiste and Mehr, Negar},
  booktitle={24th International Conference on Autonomous Agents and Multiagent Systems (AAMAS)},
  year={2025}
}
```

## Editing the page

GitHub Pages serves `docs/` from `main`, with no build step. To preview it, run `python3 -m http.server -d docs`.

- The results charts are drawn from the table in `docs/index.html`, so edit the numbers there only.
- `docs/animation/` is a copy of `public/animations/llm-mca/` in the knagpal.com repo (private), where the animation is developed. Only `index.html` differs (back link and favicon). To update the copy, with both repos side by side:

  ```sh
  rsync -a --exclude index.html ../knagpal.com/public/animations/llm-mca/ docs/animation/
  ```

  The teaser video and poster image are 1920x1080 renders of the same animation, without sound. The `LLMMCA-Animation*` files in the knagpal.com repo are smaller 960 px versions, so do not copy those over.
