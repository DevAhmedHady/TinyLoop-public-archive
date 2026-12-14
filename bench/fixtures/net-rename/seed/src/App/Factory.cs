namespace App;

public static class Factory
{
    public static Greeter CreateGreeter() => new(new CustomerRepo());
}
