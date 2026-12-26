// Murphy Desktop Pet main.py (MIT, see public/licenses/murphy.txt).
// TypeScript port of update/refresh_frame timing. Times are in seconds.
import { Dog, States } from "./dog.ts";

export const ANIMATION_FPS = 6;
export const WALK_SPEED = 55;
export const ACTION_CHANGE_SECONDS = 6;
export const actions = ["walk","idle","lick","play","sleep"] as const;
export type Action = typeof actions[number];

export class Animation extends Dog {
    state: Parameters<Dog["chooseNextState"]>[0] = States.sitIdle;
    action: Action = "idle";
    frameIndex = 0;
    frameElapsed = 0;
    actionElapsed = 0;
    direction = 1;
    duration = ACTION_CHANGE_SECONDS;
    rate = 1;

    start(action: Action, duration = ACTION_CHANGE_SECONDS) {
        this.action = action;
        this.duration = duration;
        this.frameIndex = 0;
        this.frameElapsed = this.actionElapsed = 0;
        this.rate = 1;
    }

    next() {
        this.state = this.chooseNextState(this.state);
        switch (this.state) {
            case States.sitIdle:
                this.start(Math.random()<.5 ? "lick" : "idle");
                break;
            case States.lie:
                this.start("sleep");
                break;
            case States.idleWithBall:
                this.start("play", 8 / ANIMATION_FPS);
                break;
            default:
                this.start("walk");
                this.direction = this.state === States.walkRight || this.state === States.runRight ? 1 : -1;
                // Murphy supplies one complete walk cycle. Speed up the same
                // frames and travel together for the run nodes of Dog.sequence.
                if (this.state === States.runRight || this.state === States.runLeft) this.rate = 1.5;
        }
    }

    advance(elapsed: number) {
        this.frameElapsed += elapsed * this.rate;
        if (this.frameElapsed >= 1 / ANIMATION_FPS) {
            this.frameElapsed %= 1 / ANIMATION_FPS;
            this.frameIndex = (this.frameIndex + 1) % 4;
        }
        this.actionElapsed += elapsed;
        if (this.actionElapsed >= this.duration) this.next();
    }
}
