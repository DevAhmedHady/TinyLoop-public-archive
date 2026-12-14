using App;
using Xunit;

public class GreeterTests
{
    [Fact]
    public void GreetsKnownCustomer() => Assert.Equal("Hello, Nour", new Greeter(new CustomerRepository()).Greet(1));

    [Fact]
    public void FactoryWorks() => Assert.Equal("Hello, guest", Factory.CreateGreeter().Greet(9));
}
